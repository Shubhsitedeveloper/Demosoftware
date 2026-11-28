/**
 * Step-up ("Confirm it's you") for admin rights, two-step enrolment and full-number export,
 * security alerts for admins, and two-step sign-in required for admins after a grace period.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { base32Decode, totp } from "@/lib/totp";
import { actionUser, getCurrentUser, hashPassword, requireUser } from "@/lib/auth";
import { beginSetup, confirmSetup, disableTwoStep } from "@/lib/two-step";
import { securityAlertsFor } from "@/lib/security-alerts";
import { REAUTH_REQUIRED } from "@/lib/session-core";
import { createUserAction, setActiveAction, updateUserAction } from "@/app/(app)/team/actions";
import { confirmItsYouAction, confirmTwoStepAction, purgeLeadsAction, startTwoStepSetupAction } from "@/app/(app)/settings/actions";
import { GET as exportLeads } from "@/app/api/leads/export/route";
import { makeUser, signInAs, uid } from "./fixtures";

const PW = "Owner-pass-2026";
type U = Awaited<ReturnType<typeof makeUser>>;

async function admin(): Promise<U> {
  return makeUser("ADMIN", { passwordHash: await hashPassword(PW) });
}

function userForm(fields: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

const newUser = (role: string, extra: Record<string, string> = {}) =>
  userForm({ name: `New ${uid()}`, email: `new-${uid()}@example.invalid`, role, payoutShare: "70", password: "Temporary123x", ...extra });

const editForm = (u: U, role: string, extra: Record<string, string> = {}) =>
  userForm({ name: u.name, email: u.email, role, payoutShare: String(u.payoutShare), ...extra });

describe("admin rights need Confirm it's you", () => {
  let owner: U;
  let second: U;
  beforeEach(async () => {
    owner = await admin();
    second = await admin();
    await signInAs(owner.id);
  });

  it("a session alone cannot create an admin; with the password it can, and the other admins are alerted", async () => {
    const form = newUser("ADMIN");
    const email = String(form.get("email"));
    expect(await createUserAction(form)).toEqual({ ok: false, error: "Enter your own password to confirm it's you" });
    expect(await createUserAction(newUser("ADMIN", { email, authPassword: "wrong-pass-1" }))).toEqual({ ok: false, error: "Your password is incorrect" });
    expect(await db.user.findUnique({ where: { email } })).toBeNull();

    const ok = await createUserAction(newUser("ADMIN", { email, authPassword: PW }));
    expect(ok.ok).toBe(true);
    const created = await db.user.findUniqueOrThrow({ where: { email } });
    expect(created.role).toBe("ADMIN");
    // A new admin gets a fresh 7-day grace period for two-step sign-in.
    expect(created.twoStepDueAt!.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);

    const alerts = await securityAlertsFor(second.id, null);
    expect(alerts.some((a) => a.sentence.includes(created.name) && a.sentence.includes("as Admin"))).toBe(true);
    // Not shown back to the session that did it (it just confirmed it was them).
    const mySession = (await getCurrentUser())!.sessionId;
    expect((await securityAlertsFor(owner.id, null, mySession)).some((a) => a.sentence.includes(created.name))).toBe(false);
    // Dismissed alerts are not shown again.
    expect(await securityAlertsFor(second.id, new Date(Date.now() + 1000))).toEqual([]);
  });

  it("an agent or team leader can still be added without it", async () => {
    expect((await createUserAction(newUser("AGENT"))).ok).toBe(true);
  });

  it("promoting to admin and demoting an admin need it", async () => {
    const agent = await makeUser("AGENT");
    expect(await updateUserAction(agent.id, editForm(agent, "ADMIN"))).toEqual({ ok: false, error: "Enter your own password to confirm it's you" });
    expect((await db.user.findUniqueOrThrow({ where: { id: agent.id } })).role).toBe("AGENT");
    expect(await updateUserAction(second.id, editForm(second, "AGENT"))).toEqual({ ok: false, error: "Enter your own password to confirm it's you" });
    expect((await db.user.findUniqueOrThrow({ where: { id: second.id } })).role).toBe("ADMIN");

    expect((await updateUserAction(agent.id, editForm(agent, "ADMIN", { authPassword: PW }))).ok).toBe(true);
    const promoted = await db.user.findUniqueOrThrow({ where: { id: agent.id } });
    expect(promoted.role).toBe("ADMIN");
    expect(promoted.twoStepDueAt).not.toBeNull();
    // Other changes (share, phone) stay one step.
    expect((await updateUserAction(promoted.id, editForm(promoted, "ADMIN", { payoutShare: "50" }))).ok).toBe(true);
  });

  it("deactivating or reactivating an admin needs it", async () => {
    expect(await setActiveAction(second.id, false, null)).toEqual({ ok: false, error: "Enter your own password to confirm it's you" });
    expect((await db.user.findUniqueOrThrow({ where: { id: second.id } })).active).toBe(true);
    expect((await setActiveAction(second.id, false, null, { password: PW })).ok).toBe(true);
    expect((await db.user.findUniqueOrThrow({ where: { id: second.id } })).active).toBe(false);
    expect(await setActiveAction(second.id, true)).toEqual({ ok: false, error: "Enter your own password to confirm it's you" });
    expect((await setActiveAction(second.id, true, null, { password: PW })).ok).toBe(true);
    // An agent stays one click.
    const agent = await makeUser("AGENT");
    expect((await setActiveAction(agent.id, false, null)).ok).toBe(true);
  });
});

describe("turning on two-step sign-in", () => {
  it("needs the account password, so a stolen session cannot enrol its own phone", async () => {
    const owner = await admin();
    await signInAs(owner.id);
    const setup = await startTwoStepSetupAction({ password: PW });
    if (!setup.ok) throw new Error(setup.error);
    const code = totp(base32Decode(setup.data.secret), Date.now());
    expect(await confirmTwoStepAction({ password: "", code })).toEqual({ ok: false, error: "Enter your password to turn on two-step sign-in" });
    expect(await confirmTwoStepAction({ password: "wrong-pass-1", code })).toEqual({ ok: false, error: "Your password is incorrect" });
    expect((await db.user.findUniqueOrThrow({ where: { id: owner.id } })).totpEnabledAt).toBeNull();

    const on = await confirmTwoStepAction({ password: PW, code });
    expect(on.ok).toBe(true);
    const after = await db.user.findUniqueOrThrow({ where: { id: owner.id } });
    expect(after.totpEnabledAt).not.toBeNull();
    expect(after.twoStepDueAt).toBeNull();
  });

  it("writes wrong passwords and codes to the audit log (first and limit-crossing only)", async () => {
    const owner = await admin();
    const { secret } = await beginSetup(owner.id, PW);
    await expect(confirmSetup(owner.id, "wrong-pass-1", "000000")).rejects.toThrow("Your password is incorrect");
    await expect(confirmSetup(owner.id, PW, "abcdef")).rejects.toThrow("That code is not right");
    await expect(confirmSetup(owner.id, PW, "abcdef")).rejects.toThrow("That code is not right");
    const rows = await db.auditLog.findMany({ where: { userId: owner.id, action: "user.two_step_setup_failed" } });
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0].meta!)).toEqual({ reason: "password" });
    await confirmSetup(owner.id, PW, "abcdef").catch(() => {});
    await confirmSetup(owner.id, PW, "abcdef").catch(() => {});
    // Sixth try: over the limit, refused without checking, logged once as throttled.
    await expect(confirmSetup(owner.id, PW, totp(base32Decode(secret), Date.now()))).rejects.toThrow(/Too many wrong attempts/);
    const all = await db.auditLog.findMany({ where: { userId: owner.id, action: "user.two_step_setup_failed" } });
    expect(all.map((r) => JSON.parse(r.meta!))).toContainEqual({ throttled: true });
    expect(all).toHaveLength(2);
  });
});

describe("full-number export and data deletion need a recent confirmation", () => {
  it("sends the browser to Confirm it's you, then allows the download for 10 minutes", async () => {
    const owner = await admin();
    await signInAs(owner.id); // a session row with no recent confirmation (an old or stolen cookie)
    const req = () => new NextRequest("http://localhost/api/leads/export?status=NEW");
    const first = await exportLeads(req());
    expect(first.status).toBe(303);
    const to = new URL(first.headers.get("location")!);
    expect(to.pathname).toBe("/settings/confirm");
    expect(to.searchParams.get("next")).toBe("/api/leads/export?status=NEW");
    expect(await db.auditLog.count({ where: { userId: owner.id, action: "lead.export" } })).toBe(0);

    expect(await confirmItsYouAction({ password: "wrong-pass-1" })).toEqual({ ok: false, error: "Your password is incorrect" });
    expect((await exportLeads(req())).status).toBe(303);
    expect((await confirmItsYouAction({ password: PW })).ok).toBe(true);
    const ok = await exportLeads(req());
    expect(ok.status).toBe(200);
    await ok.body?.cancel();

    // Ten minutes later it asks again.
    await db.session.updateMany({ where: { userId: owner.id }, data: { reauthAt: new Date(Date.now() - 11 * 60_000) } });
    expect((await exportLeads(req())).status).toBe(303);
  });

  it("purge refuses without it", async () => {
    const owner = await admin();
    await signInAs(owner.id);
    expect(await purgeLeadsAction(3650)).toEqual({ ok: false, error: REAUTH_REQUIRED });
    await confirmItsYouAction({ password: PW });
    expect((await purgeLeadsAction(3650)).ok).toBe(true);
  });
});

describe("two-step sign-in required for admins", () => {
  it("is only a reminder during the grace period", async () => {
    const owner = await admin();
    await signInAs(owner.id);
    expect(await requireUser()).toMatchObject({ id: owner.id, twoStepOverdue: false });
    expect((await getCurrentUser())?.twoStepDueAt).toBeInstanceOf(Date);
  });

  it("after it, sends the admin to the setup page, which still works, until it is on", async () => {
    const owner = await admin();
    await db.user.update({ where: { id: owner.id }, data: { twoStepDueAt: new Date(Date.now() - 1000) } });
    await signInAs(owner.id);
    await expect(requireUser()).rejects.toThrow("NEXT_REDIRECT:/two-step-setup");
    expect(await getCurrentUser()).toBeNull();
    await expect(actionUser(["ADMIN"])).rejects.toThrow(/Two-step sign-in is now required/);

    const setup = await startTwoStepSetupAction({ password: PW });
    if (!setup.ok) throw new Error(setup.error);
    const on = await confirmTwoStepAction({ password: PW, code: totp(base32Decode(setup.data.secret), Date.now()) });
    expect(on.ok).toBe(true);
    expect(await requireUser()).toMatchObject({ id: owner.id, twoStepOverdue: false, twoStepDueAt: null });
  });

  it("an admin who turns it off (for a new phone) is asked to set it up again straight away", async () => {
    const owner = await admin();
    const { secret } = await beginSetup(owner.id, PW);
    const key = base32Decode(secret);
    await confirmSetup(owner.id, PW, totp(key, Date.now()));
    await db.user.update({ where: { id: owner.id }, data: { totpLastStep: null } });
    await disableTwoStep(owner.id, PW, totp(key, Date.now()));
    await signInAs(owner.id);
    await expect(requireUser()).rejects.toThrow("NEXT_REDIRECT:/two-step-setup");
  });

  it("does not apply to agents", async () => {
    const agent = await makeUser("AGENT");
    await db.user.update({ where: { id: agent.id }, data: { twoStepDueAt: new Date(Date.now() - 86_400_000) } });
    await signInAs(agent.id);
    expect(await requireUser()).toMatchObject({ id: agent.id, twoStepOverdue: false });
  });
});
