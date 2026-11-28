/** Sign-in against the database: two-step codes under parallel requests, and the forced password change. */
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { base32Decode, totp, verifyTotp } from "@/lib/totp";
import { beginSetup, completeChallenge, confirmSetup, startChallenge } from "@/lib/two-step";
import { actionUser, changeOwnPassword, getCurrentUser, getSessionUser, hashPassword, requireUser } from "@/lib/auth";
import { markPaid } from "@/app/(app)/earnings/actions";
import { GET as searchLeads } from "@/app/api/leads/search/route";
import { NextRequest } from "next/server";
import { LEGACY_CHALLENGE_COOKIE } from "@/lib/session-core";
import { makeUser, requestKey, signInAs } from "./fixtures";
import { readCookie, setCookie } from "./request";

const SETUP_PW = "Setup-pass-2026";

/** A user with two-step sign-in turned on through the real setup flow. Returns the secret. */
async function withTwoStep() {
  const user = await makeUser("AGENT", { passwordHash: await hashPassword(SETUP_PW) });
  const { secret } = await beginSetup(user.id, SETUP_PW);
  const recovery = await confirmSetup(user.id, SETUP_PW, totp(base32Decode(secret), Date.now()));
  // The setup used up the current code; start from a clean slate so the test can use it once more.
  await db.user.update({ where: { id: user.id }, data: { totpLastStep: null } });
  return { user, key: base32Decode(secret), recovery };
}

/** A 6-digit code that is wrong right now (and for the neighbouring steps). */
function wrongCode(key: Buffer) {
  for (let n = 0; ; n++) {
    const c = String(n).padStart(6, "0");
    if (verifyTotp(key, c, Date.now(), { window: 2 }) === null) return c;
  }
}

const NOT_RIGHT = /That code is not right/;

describe("two-step sign-in under parallel requests", () => {
  it("checks at most 5 of 20 simultaneous wrong codes for one sign-in", async () => {
    const { user, key } = await withTwoStep();
    await startChallenge(user.id, "/leads");
    expect(readCookie(LEGACY_CHALLENGE_COOKIE)).toBeTruthy();
    const token = readCookie(LEGACY_CHALLENGE_COOKIE)!;
    const code = wrongCode(key);
    const results = await Promise.all(
      Array.from({ length: 20 }, async () => {
        setCookie(LEGACY_CHALLENGE_COOKIE, token); // a refused request clears the cookie; the attacker resends it
        return completeChallenge(code);
      }),
    );
    expect(results.every((r) => !r.ok)).toBe(true);
    const checked = results.filter((r) => !r.ok && NOT_RIGHT.test(r.error));
    expect(checked.length).toBeLessThanOrEqual(5);
    expect(checked.length).toBeGreaterThan(0);
    const challenge = await db.loginChallenge.findFirstOrThrow({ where: { userId: user.id } });
    expect(challenge.attempts).toBe(5);
  });

  it("checks at most the account limit (10 in 15 minutes) across sign-ins", async () => {
    const { user, key } = await withTwoStep();
    // 8 wrong codes already counted for this account.
    await db.throttle.create({ data: { key: `totp:${user.id}`, count: 8, resetAt: new Date(Date.now() + 10 * 60_000) } });
    await startChallenge(user.id, undefined);
    const token = readCookie(LEGACY_CHALLENGE_COOKIE)!;
    const results = await Promise.all(
      Array.from({ length: 20 }, async () => {
        setCookie(LEGACY_CHALLENGE_COOKIE, token);
        return completeChallenge(wrongCode(key));
      }),
    );
    expect(results.filter((r) => !r.ok && NOT_RIGHT.test(r.error)).length).toBeLessThanOrEqual(2);
    expect(results.some((r) => !r.ok && r.throttled)).toBe(true);
  });

  it("accepts the right code exactly once when it is sent 10 times at once, and never again", async () => {
    const { user, key } = await withTwoStep();
    await startChallenge(user.id, "/sales");
    const token = readCookie(LEGACY_CHALLENGE_COOKIE)!;
    const code = totp(key, Date.now());
    const results = await Promise.all(
      Array.from({ length: 10 }, async () => {
        setCookie(LEGACY_CHALLENGE_COOKIE, token);
        return completeChallenge(code);
      }),
    );
    const ok = results.filter((r) => r.ok);
    expect(ok).toHaveLength(1);
    expect(ok[0]).toMatchObject({ userId: user.id, next: "/sales", usedRecoveryCode: false });

    // The same code on a new sign-in (a replay) is refused.
    await startChallenge(user.id, undefined);
    const replay = await completeChallenge(code);
    expect(replay.ok).toBe(false);
  });

  it("a recovery code works once, even when sent 5 times at once", async () => {
    const { user, recovery } = await withTwoStep();
    await startChallenge(user.id, undefined);
    const token = readCookie(LEGACY_CHALLENGE_COOKIE)!;
    const code = recovery[0].toLowerCase();
    const results = await Promise.all(
      Array.from({ length: 5 }, async () => {
        setCookie(LEGACY_CHALLENGE_COOKIE, token);
        return completeChallenge(code);
      }),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => r.ok)).toMatchObject({ usedRecoveryCode: true, recoveryCodesLeft: recovery.length - 1 });
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).recoveryCodes).toHaveLength(recovery.length - 1);
  });
});

describe("forced password change", () => {
  const TEMP = "Temporary123";
  let user: Awaited<ReturnType<typeof makeUser>>;
  let token: string;

  beforeEach(async () => {
    user = await makeUser("ADMIN", { mustChangePassword: true, passwordHash: await hashPassword(TEMP) });
    token = await signInAs(user.id);
  });

  it("keeps the user out of the app, its actions and its APIs until the password is changed", async () => {
    expect(await getSessionUser()).toMatchObject({ id: user.id, mustChangePassword: true });
    expect(await getCurrentUser()).toBeNull();
    await expect(requireUser()).rejects.toThrow("NEXT_REDIRECT:/change-password");
    await expect(actionUser(["ADMIN"])).rejects.toThrow("Please change your password before continuing.");
    expect(await markPaid({ userId: user.id, month: "2026-10", amount: 1, requestKey: requestKey() })).toEqual({
      ok: false,
      error: "Please change your password before continuing.",
    });
    const res = await searchLeads(new NextRequest("http://localhost/api/leads/search?q=customer"));
    expect(res.status).toBe(401);
  });

  it("changing it opens the app, keeps this device and signs out the others", async () => {
    const other = await db.session.create({ data: { tokenHash: `other-${user.id}`, userId: user.id, expiresAt: new Date(Date.now() + 86_400_000) } });
    await expect(changeOwnPassword(user.id, { current: "wrong-one-1", next: "BrandNew2026x", confirm: "BrandNew2026x" })).rejects.toThrow(
      "Current password is incorrect",
    );
    await changeOwnPassword(user.id, { current: TEMP, next: "BrandNew2026x", confirm: "BrandNew2026x" });

    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.mustChangePassword).toBe(false);
    expect(after.passwordChangedAt).not.toBeNull();
    expect(await db.session.findUnique({ where: { id: other.id } })).toBeNull();
    expect(await db.session.count({ where: { userId: user.id } })).toBe(1);
    expect(token).toBeTruthy();
    expect(await getCurrentUser()).toMatchObject({ id: user.id, mustChangePassword: false });
    await expect(actionUser(["ADMIN"])).resolves.toMatchObject({ id: user.id });
  });
});
