/**
 * Round 6 security: alerts reach the owner from any session but the one that made the change,
 * an admin two-step reset is required again at the next sign-in, one step-up and quota gate on
 * every export, "Remind me tomorrow" on the required setup page, and signing out one device.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { sha256 } from "@/lib/crypto";
import { base32Decode, totp } from "@/lib/totp";
import { getCurrentUser, hashPassword, requireUser } from "@/lib/auth";
import { beginSetup, confirmSetup, postponeTwoStep, POSTPONES_USED } from "@/lib/two-step";
import { securityAlertsFor } from "@/lib/security-alerts";
import { EXPORT_LIMIT } from "@/lib/export-gate";
import { LEGACY_SESSION_COOKIE, TWO_STEP_BANNER_COOKIE, TWO_STEP_MAX_POSTPONES } from "@/lib/session-core";
import { createUserAction, resetTwoStepAction } from "@/app/(app)/team/actions";
import { confirmItsYouAction, hideTwoStepBannerAction, postponeTwoStepAction, signOutDeviceAction } from "@/app/(app)/settings/actions";
import { GET as exportPayouts } from "@/app/api/earnings/export/route";
import { GET as exportLeads } from "@/app/api/leads/export/route";
import { makeUser, signInAs, uid } from "./fixtures";
import { readCookie, setCookie } from "./request";

const PW = "Owner-pass-2026";
type U = Awaited<ReturnType<typeof makeUser>>;

const admin = async (): Promise<U> => makeUser("ADMIN", { passwordHash: await hashPassword(PW) });
const sessionIdOf = async (token: string) => (await db.session.findUniqueOrThrow({ where: { tokenHash: sha256(token) } })).id;
const useSession = (token: string) => setCookie(LEGACY_SESSION_COOKIE, token);

function adminForm() {
  const f = new FormData();
  const fields = { name: `Added ${uid()}`, email: `added-${uid()}@example.invalid`, role: "ADMIN", payoutShare: "70", password: "Temporary123x", authPassword: PW };
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

async function withTwoStep(u: U) {
  const { secret } = await beginSetup(u.id, PW);
  await confirmSetup(u.id, PW, totp(base32Decode(secret), Date.now()));
}

describe("security alerts reach the owner unless it was the same session", () => {
  it("a change made with the owner's account on another device is shown to the owner, with that device", async () => {
    const owner = await admin();
    const ownerPhone = await signInAs(owner.id);
    const attacker = await signInAs(owner.id); // same account, another device (e.g. a stolen password)
    useSession(attacker);
    const form = adminForm();
    expect((await createUserAction(form)).ok).toBe(true);
    const name = String(form.get("name"));

    const row = await db.auditLog.findFirstOrThrow({ where: { userId: owner.id, action: "user.create" }, orderBy: { createdAt: "desc" } });
    expect(JSON.parse(row.meta!)).toMatchObject({ alert: true, session: await sessionIdOf(attacker), device: "Unknown device" });

    const onPhone = await securityAlertsFor(owner.id, null, await sessionIdOf(ownerPhone));
    const hit = onPhone.find((a) => a.sentence.includes(name));
    expect(hit).toMatchObject({ ownAccount: true, from: "Unknown device" });
    // The session that made it does not get its own change back.
    expect((await securityAlertsFor(owner.id, null, await sessionIdOf(attacker))).some((a) => a.sentence.includes(name))).toBe(false);
  });

  it("another admin's change is shown to every session of the owner, and the layout passes the session", async () => {
    const owner = await admin();
    const other = await admin();
    const token = await signInAs(owner.id);
    useSession(await signInAs(other.id));
    const form = adminForm();
    expect((await createUserAction(form)).ok).toBe(true);
    useSession(token);
    const me = (await getCurrentUser())!;
    expect(me.sessionId).toBe(await sessionIdOf(token));
    const alerts = await securityAlertsFor(owner.id, null, me.sessionId);
    expect(alerts.find((a) => a.sentence.includes(String(form.get("name"))))).toMatchObject({ ownAccount: false });
  });
});

describe("an admin's two-step reset by another admin", () => {
  it("makes setup required at the next sign-in, not after a new week", async () => {
    const owner = await admin();
    const lost = await admin();
    await withTwoStep(lost);
    await signInAs(owner.id);
    expect((await resetTwoStepAction(lost.id, { password: PW })).ok).toBe(true);
    const after = await db.user.findUniqueOrThrow({ where: { id: lost.id } });
    expect(after.totpEnabledAt).toBeNull();
    expect(after.twoStepDueAt!.getTime()).toBeLessThanOrEqual(Date.now());
    expect(await db.session.count({ where: { userId: lost.id } })).toBe(0);
    await signInAs(lost.id);
    await expect(requireUser()).rejects.toThrow("NEXT_REDIRECT:/two-step-setup");
  });
});

describe("every export goes through one step-up and quota gate", () => {
  const payouts = () => new NextRequest("http://localhost/api/earnings/export?month=2026-10");
  const leads = () => new NextRequest("http://localhost/api/leads/export?status=NEW");

  it("the payouts export asks for Confirm it's you first, then downloads", async () => {
    const owner = await admin();
    await signInAs(owner.id);
    const first = await exportPayouts(payouts());
    expect(first.status).toBe(303);
    const to = new URL(first.headers.get("location")!);
    expect(to.pathname).toBe("/settings/confirm");
    expect(to.searchParams.get("next")).toBe("/api/earnings/export?month=2026-10");
    expect(await db.auditLog.count({ where: { userId: owner.id, action: "export.payouts" } })).toBe(0);
    expect((await confirmItsYouAction({ password: PW })).ok).toBe(true);
    const ok = await exportPayouts(payouts());
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toContain("text/csv");
  });

  it("agents get 403 and signed-out requests 401", async () => {
    await signInAs((await makeUser("AGENT")).id);
    expect((await exportPayouts(payouts())).status).toBe(403);
    setCookie(LEGACY_SESSION_COOKIE, "nope");
    expect((await exportPayouts(payouts())).status).toBe(401);
  });

  it("parallel downloads cannot pass the shared quota (leads and payouts together)", async () => {
    const owner = await admin();
    await signInAs(owner.id);
    await confirmItsYouAction({ password: PW });
    const res = await Promise.all([
      ...Array.from({ length: 8 }, () => exportPayouts(payouts())),
      ...Array.from({ length: 7 }, () => exportLeads(leads())),
    ]);
    await Promise.all(res.map((r) => r.body?.cancel().catch(() => {})));
    const codes = res.map((r) => r.status);
    expect(codes.filter((c) => c === 200)).toHaveLength(EXPORT_LIMIT);
    expect(codes.filter((c) => c === 429)).toHaveLength(15 - EXPORT_LIMIT);
    expect(res.find((r) => r.status === 429)!.headers.get("retry-after")).toMatch(/^\d+$/);
  });
});

describe("Remind me tomorrow on the required setup page", () => {
  let owner: U;
  beforeEach(async () => {
    owner = await admin();
    await db.user.update({ where: { id: owner.id }, data: { twoStepDueAt: new Date(Date.now() - 1000) } });
    await signInAs(owner.id);
  });

  it("needs the password, opens the app for one day, and every admin is told", async () => {
    const other = await admin();
    expect(await postponeTwoStepAction({ password: "" })).toEqual({ ok: false, error: "Enter your password to continue" });
    expect(await postponeTwoStepAction({ password: "wrong-pass-1" })).toEqual({ ok: false, error: "Your password is incorrect" });
    await expect(requireUser()).rejects.toThrow("NEXT_REDIRECT:/two-step-setup");

    const ok = await postponeTwoStepAction({ password: PW });
    expect(ok).toMatchObject({ ok: true, data: { left: TWO_STEP_MAX_POSTPONES - 1 } });
    const u = await requireUser();
    expect(u.twoStepOverdue).toBe(false);
    expect(u.twoStepDueAt!.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    expect(u.twoStepDueAt!.getTime()).toBeLessThanOrEqual(Date.now() + 24 * 3_600_000);
    expect((await securityAlertsFor(other.id, null)).some((a) => a.sentence.includes("postponed turning on two-step"))).toBe(true);
  });

  it("is limited, also when pressed many times at once", async () => {
    const res = await Promise.allSettled(Array.from({ length: 5 }, () => postponeTwoStep(owner.id, PW)));
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(TWO_STEP_MAX_POSTPONES);
    const refused = res.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(refused.every((r) => (r.reason as Error).message === POSTPONES_USED)).toBe(true);
    expect((await db.user.findUniqueOrThrow({ where: { id: owner.id } })).twoStepPostpones).toBe(TWO_STEP_MAX_POSTPONES);
    // The last press still gave only one day from then, not three.
    expect((await db.user.findUniqueOrThrow({ where: { id: owner.id } })).twoStepDueAt!.getTime()).toBeLessThanOrEqual(Date.now() + 86_400_000);
  });

  it("cannot push a deadline that is still far away, and turning two-step on resets the count", async () => {
    await postponeTwoStep(owner.id, PW);
    await db.user.update({ where: { id: owner.id }, data: { twoStepDueAt: new Date(Date.now() + 5 * 86_400_000) } });
    await expect(postponeTwoStep(owner.id, PW)).rejects.toThrow("You can postpone only once the deadline has come");
    await withTwoStep(owner);
    expect((await db.user.findUniqueOrThrow({ where: { id: owner.id } })).twoStepPostpones).toBe(0);
  });
});

describe("the two-step reminder banner", () => {
  it("can be hidden for today, except in its last 2 days", async () => {
    const owner = await admin();
    await signInAs(owner.id);
    expect((await hideTwoStepBannerAction()).ok).toBe(true);
    expect(readCookie(TWO_STEP_BANNER_COOKIE)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await db.user.update({ where: { id: owner.id }, data: { twoStepDueAt: new Date(Date.now() + 86_400_000) } });
    expect((await hideTwoStepBannerAction()).ok).toBe(false);
  });
});

describe("Signed-in devices", () => {
  it("signs out one other device, never this one or someone else's", async () => {
    const me = await makeUser("AGENT");
    const stranger = await makeUser("AGENT");
    const here = await signInAs(me.id);
    const old = await signInAs(me.id);
    const theirs = await signInAs(stranger.id);
    useSession(here);
    expect((await signOutDeviceAction(await sessionIdOf(old))).ok).toBe(true);
    expect(await db.session.count({ where: { tokenHash: sha256(old) } })).toBe(0);
    expect(await signOutDeviceAction(await sessionIdOf(here))).toEqual({ ok: false, error: "This is the device you are using. Use Sign out in the menu instead." });
    expect(await signOutDeviceAction(await sessionIdOf(theirs))).toEqual({ ok: false, error: "That device is already signed out" });
    expect(await db.session.count({ where: { tokenHash: sha256(theirs) } })).toBe(1);
    expect(await db.auditLog.count({ where: { userId: me.id, action: "user.session_revoke" } })).toBe(1);
  });
});
