import "server-only";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { blindIndex, decrypt, encrypt, randomToken, sha256 } from "./crypto";
import { currentSessionHash, markSessionConfirmed, secureCookie } from "./auth";
import { audit } from "./audit";
import { failureAudit, minutesText } from "./attempts";
import {
  challengeCookieName,
  HOST_CHALLENGE_COOKIE,
  LEGACY_CHALLENGE_COOKIE,
  readChallengeToken as readToken,
  safeNextPath,
  TWO_STEP_MAX_POSTPONES,
  TWO_STEP_POSTPONE_MS,
  twoStepDeadline,
} from "./session-core";
import { throttleClear, throttleTake } from "./throttle";
import { clearTwoStepWith } from "./two-step-reset";
import { qrPath } from "./qr";
import {
  base32Decode,
  consumeRecoveryCode,
  generateRecoveryCodes,
  generateTotpSecret,
  looksLikeRecoveryCode,
  normalizeRecoveryCode,
  otpauthUri,
  verifyTotp,
} from "./totp";

/**
 * Two-step sign-in with an authenticator app (TOTP). After the password is accepted
 * a short-lived challenge is stored (hashed) and its token goes in an httpOnly
 * cookie; a session is created only once a code or a recovery code is accepted.
 */

const CHALLENGE_MINUTES = 5;
const MAX_TRIES_PER_CHALLENGE = 5;
const MAX_TRIES_PER_USER = 10; // codes per account in 15 minutes, across challenges
const MAX_MANAGE_TRIES = 5; // wrong passwords or codes on the Settings and Team screens
const WINDOW_MS = 15 * 60_000;
const ISSUER = "GroMo CRM";

const recoveryHash = (normalized: string) => blindIndex(`recovery:${normalized}`);
const secretOf = (enc: string) => base32Decode(decrypt(enc));

async function readChallengeToken() {
  const jar = await cookies();
  return readToken((n) => jar.get(n)?.value, secureCookie());
}

async function clearChallengeCookie() {
  const jar = await cookies();
  for (const n of [HOST_CHALLENGE_COOKIE, LEGACY_CHALLENGE_COOKIE]) if (jar.get(n)) jar.delete(n);
}

/** Password accepted for a user with two-step sign-in: remember that for a few minutes. */
export async function startChallenge(userId: string, next: string | undefined) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + CHALLENGE_MINUTES * 60_000);
  await db.loginChallenge.deleteMany({ where: { OR: [{ userId }, { expiresAt: { lt: new Date() } }] } }).catch(() => {});
  await db.loginChallenge.create({ data: { tokenHash: sha256(token), userId, next: next ? safeNextPath(next) : null, expiresAt } });
  const secure = secureCookie();
  (await cookies()).set(challengeCookieName(secure), token, { httpOnly: true, secure, sameSite: "lax", path: "/", expires: expiresAt });
}

/** The challenge waiting for a code in this browser, if it is still valid. */
export async function pendingChallenge() {
  const token = await readChallengeToken();
  if (!token) return null;
  const c = await db.loginChallenge.findUnique({ where: { tokenHash: sha256(token) }, include: { user: { select: { email: true, active: true, totpSecretEnc: true } } } });
  if (!c || c.expiresAt < new Date() || c.attempts >= MAX_TRIES_PER_CHALLENGE || !c.user.active || !c.user.totpSecretEnc) return null;
  return { id: c.id, userId: c.userId, next: c.next, email: c.user.email };
}

export async function cancelChallenge() {
  const token = await readChallengeToken();
  if (token) await db.loginChallenge.deleteMany({ where: { tokenHash: sha256(token) } });
  await clearChallengeCookie();
}

export type ChallengeResult =
  | { ok: true; userId: string; next: string | null; usedRecoveryCode: boolean; recoveryCodesLeft: number }
  | { ok: false; error: string; restart?: boolean; userId?: string; audit?: boolean; throttled?: boolean };

/**
 * Counts one code attempt on a challenge in a single statement: only requests that find
 * attempts < 5 get through, however many arrive at once. False when none are left (or it expired).
 */
export async function takeChallengeAttempt(challengeId: string): Promise<boolean> {
  const res = await db.loginChallenge.updateMany({
    where: { id: challengeId, attempts: { lt: MAX_TRIES_PER_CHALLENGE }, expiresAt: { gt: new Date() } },
    data: { attempts: { increment: 1 } },
  });
  return res.count === 1;
}

/**
 * Accepts a fresh 6-digit code (each code works once) or an unused recovery code.
 * Both limits are taken atomically before the code is checked, so parallel requests
 * get at most 5 guesses per challenge and 10 per account in 15 minutes.
 */
export async function completeChallenge(code: string): Promise<ChallengeResult> {
  const pending = await pendingChallenge();
  const timedOut = { ok: false as const, restart: true, error: "Your sign-in timed out. Enter your email and password again." };
  if (!pending) {
    await clearChallengeCookie();
    return timedOut;
  }
  if (!(await takeChallengeAttempt(pending.id))) {
    await clearChallengeCookie();
    return { ...timedOut, error: "Too many wrong codes for this sign-in. Enter your email and password again." };
  }
  const tKey = `totp:${pending.userId}`;
  const gate = await throttleTake(tKey, MAX_TRIES_PER_USER, WINDOW_MS);
  const counted = failureAudit([{ count: gate.count, limit: MAX_TRIES_PER_USER }]);
  if (!gate.ok) {
    return { ok: false, userId: pending.userId, audit: counted.log, throttled: true, error: `Too many wrong codes. Try again in ${minutesText(gate.retryAfter)}.` };
  }

  const user = await db.user.findUniqueOrThrow({ where: { id: pending.userId } });
  const accepted = await acceptCode(user, code);
  if (!accepted) {
    return { ok: false, userId: pending.userId, audit: counted.log, throttled: false, error: "That code is not right. Check that the time on your phone is correct and try again." };
  }
  await Promise.all([
    db.loginChallenge.deleteMany({ where: { id: pending.id } }),
    throttleClear(tKey),
    db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }),
    clearChallengeCookie(),
  ]);
  return { ok: true, userId: user.id, next: pending.next, usedRecoveryCode: accepted.recovery, recoveryCodesLeft: accepted.left };
}

type TwoStepUser = { id: string; totpSecretEnc: string | null; totpLastStep: number | null; recoveryCodes: string[] };

/**
 * Checks a code for an enabled user and records its use atomically, so the same
 * code (or recovery code) cannot be accepted twice even by parallel requests.
 */
async function acceptCode(user: TwoStepUser, code: string): Promise<{ recovery: boolean; left: number } | null> {
  if (!user.totpSecretEnc) return null;
  const step = verifyTotp(secretOf(user.totpSecretEnc), code, Date.now(), { afterStep: user.totpLastStep });
  if (step !== null) {
    const res = await db.user.updateMany({
      where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return res.count === 1 ? { recovery: false, left: user.recoveryCodes.length } : null;
  }
  if (!looksLikeRecoveryCode(code)) return null;
  const remaining = consumeRecoveryCode(code, user.recoveryCodes, recoveryHash);
  if (!remaining) return null;
  const res = await db.user.updateMany({
    where: { id: user.id, recoveryCodes: { equals: user.recoveryCodes } },
    data: { recoveryCodes: remaining },
  });
  return res.count === 1 ? { recovery: true, left: remaining.length } : null;
}

// ---------- Setup and management (from the user's own Settings page) ----------

export async function twoStepStatus(userId: string) {
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { totpEnabledAt: true, recoveryCodes: true } });
  return { enabled: !!u.totpEnabledAt, enabledAt: u.totpEnabledAt, recoveryCodesLeft: u.recoveryCodes.length };
}

export type TwoStepSetup = {
  secret: string;
  uri: string;
  /** QR code of `uri` as one SVG path (drawn on a `size` x `size` grid, quiet zone included). */
  qr: { size: number; path: string };
};

/**
 * Step 1: the account password first, then a new secret, kept aside (encrypted) until the user
 * proves their app shows the right code. Asking for the password here (and again, with the code, in
 * step 2) means the last thing typed is the code, before it changes, and a wrong password shows up
 * before the user has added anything to their phone.
 */
export async function beginSetup(userId: string, password: string): Promise<TwoStepSetup> {
  if (!password) throw new Error("Enter your password to turn on two-step sign-in");
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, totpEnabledAt: true, passwordHash: true } });
  if (u.totpEnabledAt) throw new Error("Two-step sign-in is already on");
  const key = `totpsetup:${userId}`;
  const fail = await takeAttempt(key, userId, "user.two_step_setup_failed");
  if (!(await bcrypt.compare(password, u.passwordHash).catch(() => false))) return fail("Your password is incorrect", "password");
  await throttleClear(key);
  const secret = generateTotpSecret();
  await db.user.update({ where: { id: userId }, data: { totpPendingEnc: encrypt(secret) } });
  const uri = otpauthUri(ISSUER, u.email, secret);
  return { secret, uri, qr: qrPath(uri) };
}

/**
 * Takes one attempt atomically (before anything is checked) and refuses when over the limit.
 * Returns `fail`, which writes a wrong attempt to the audit log (only the first in the window and
 * the one that crosses the limit, like sign-in failures) and then throws the message.
 */
async function takeAttempt(key: string, userId: string, auditAction: string) {
  const gate = await throttleTake(key, MAX_MANAGE_TRIES, WINDOW_MS);
  const counted = failureAudit([{ count: gate.count, limit: MAX_MANAGE_TRIES }]);
  if (!gate.ok) {
    if (counted.log) await audit(userId, auditAction, "user", userId, { throttled: true });
    throw new Error(`Too many wrong attempts. Try again in ${minutesText(gate.retryAfter)}.`);
  }
  return async (message: string, reason: "password" | "code"): Promise<never> => {
    if (counted.log) await audit(userId, auditAction, "user", userId, { reason });
    throw new Error(message);
  };
}

/**
 * Step 2: the account password and the code from the app turn it on. Returns the recovery
 * codes, shown once. The password is required so that a stolen or unattended session cannot
 * enrol its own phone and lock the owner out. Every other session is signed out, so a session
 * opened before (perhaps with a stolen password) does not stay in without a code.
 * Wrong passwords and codes are written to the audit log (first and limit-crossing only).
 */
export async function confirmSetup(userId: string, password: string, code: string): Promise<string[]> {
  if (!password) throw new Error("Enter your password to turn on two-step sign-in");
  const key = `totpsetup:${userId}`;
  const fail = await takeAttempt(key, userId, "user.two_step_setup_failed");
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true, totpPendingEnc: true, totpEnabledAt: true } });
  if (u.totpEnabledAt) throw new Error("Two-step sign-in is already on");
  if (!u.totpPendingEnc) throw new Error("Start the setup again");
  if (!(await bcrypt.compare(password, u.passwordHash).catch(() => false))) return fail("Your password is incorrect", "password");
  const step = verifyTotp(secretOf(u.totpPendingEnc), code, Date.now());
  if (step === null) return fail("That code is not right. Check that you added the key correctly and that the time on your phone is correct.", "code");
  await throttleClear(key);
  const codes = generateRecoveryCodes();
  const keep = await currentSessionHash();
  await db.$transaction([
    db.user.update({
      where: { id: userId },
      data: {
        totpSecretEnc: u.totpPendingEnc,
        totpPendingEnc: null,
        totpEnabledAt: new Date(),
        totpLastStep: step,
        twoStepDueAt: null,
        twoStepPostpones: 0,
        recoveryCodes: codes.map((c) => recoveryHash(normalizeRecoveryCode(c))),
      },
    }),
    db.session.deleteMany({ where: { userId, NOT: { tokenHash: keep } } }),
    db.loginChallenge.deleteMany({ where: { userId } }),
  ]);
  return codes;
}

const twoStepSelect = { id: true, passwordHash: true, totpSecretEnc: true, totpLastStep: true, recoveryCodes: true } as const;

/** New recovery codes replace all old ones. Needs a current code from the app (or a recovery code). */
export async function regenerateRecoveryCodes(userId: string, code: string): Promise<string[]> {
  const key = `totpmanage:${userId}`;
  const fail = await takeAttempt(key, userId, "user.two_step_manage_failed");
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: twoStepSelect });
  if (!u.totpSecretEnc) throw new Error("Two-step sign-in is not on");
  if (!(await acceptCode(u, code))) return fail("That code is not right", "code");
  await throttleClear(key);
  const codes = generateRecoveryCodes();
  await db.user.update({ where: { id: userId }, data: { recoveryCodes: codes.map((c) => recoveryHash(normalizeRecoveryCode(c))) } });
  return codes;
}

/**
 * Turning it off needs both the password and a code, so a stolen session alone cannot do it.
 * For an admin it is required, so turning it off (to move to a new phone) asks them to set it up again at once.
 */
export async function disableTwoStep(userId: string, password: string, code: string): Promise<void> {
  const key = `totpmanage:${userId}`;
  const fail = await takeAttempt(key, userId, "user.two_step_manage_failed");
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: twoStepSelect });
  if (!(await bcrypt.compare(password, u.passwordHash).catch(() => false))) return fail("Password is incorrect", "password");
  if (!u.totpSecretEnc) throw new Error("Two-step sign-in is not on");
  if (!(await acceptCode(u, code))) return fail("That code is not right", "code");
  await throttleClear(key);
  await clearTwoStepWith(db, userId, { dueAt: new Date() });
}

/**
 * "Confirm it's you" before changing sign-in details or admin rights of an account, and before
 * export, purge and erase: the signed-in user's own password, plus a code from their app when
 * they use two-step sign-in. A stolen or unattended session alone is then not enough.
 * On success this session counts as recently confirmed for a few minutes.
 */
export async function confirmIdentity(userId: string, input: { password: string; code?: string }): Promise<void> {
  if (!input.password) throw new Error("Enter your own password to confirm it's you");
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: twoStepSelect });
  const code = (input.code ?? "").trim();
  if (u.totpSecretEnc && !code) throw new Error("Enter the code from your authenticator app to confirm it's you");
  const key = `reauth:${userId}`;
  const fail = await takeAttempt(key, userId, "user.reauth_failed");
  if (!(await bcrypt.compare(input.password, u.passwordHash).catch(() => false))) return fail("Your password is incorrect", "password");
  if (u.totpSecretEnc && !(await acceptCode(u, code))) return fail("That code is not right", "code");
  await throttleClear(key);
  await markSessionConfirmed();
}

/**
 * Removes two-step sign-in (also used by an admin for a colleague who lost their phone and
 * codes, with `signOut`). Shared with scripts/disable-two-step.ts. `dueAt: new Date()` makes an
 * admin set it up again at the next sign-in instead of getting a new password-only week.
 */
export async function clearTwoStep(userId: string, opts: { signOut?: boolean; dueAt?: Date } = {}): Promise<void> {
  await clearTwoStepWith(db, userId, opts);
}

export type PostponeResult = { until: Date; left: number };

/**
 * "Remind me tomorrow" on the required setup page: opens the app for 24 more hours, at most
 * TWO_STEP_MAX_POSTPONES times until two-step sign-in is turned on. It needs the account password,
 * so a stolen cookie alone cannot reopen the app, and the count is taken in one statement, so
 * parallel presses cannot get more than the limit. Only while the deadline has passed (or is
 * within the next day), so it cannot be used to push a far deadline further away.
 */
export async function postponeTwoStep(userId: string, password: string): Promise<PostponeResult> {
  if (!password) throw new Error("Enter your password to continue");
  const key = `totppostpone:${userId}`;
  const fail = await takeAttempt(key, userId, "user.two_step_postpone_failed");
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true, role: true, totpEnabledAt: true, twoStepDueAt: true, createdAt: true } });
  if (!(await bcrypt.compare(password, u.passwordHash).catch(() => false))) return fail("Your password is incorrect", "password");
  await throttleClear(key);
  const deadline = twoStepDeadline(u);
  if (!deadline) throw new Error("Two-step sign-in is not needed for this account right now");
  const now = Date.now();
  if (deadline.getTime() > now + TWO_STEP_POSTPONE_MS) throw new Error("You can postpone only once the deadline has come");
  const until = new Date(now + TWO_STEP_POSTPONE_MS);
  const res = await db.user.updateMany({
    where: { id: userId, totpEnabledAt: null, twoStepPostpones: { lt: TWO_STEP_MAX_POSTPONES } },
    data: { twoStepDueAt: until, twoStepPostpones: { increment: 1 } },
  });
  if (res.count !== 1) throw new Error(POSTPONES_USED);
  const after = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { twoStepPostpones: true } });
  return { until, left: Math.max(0, TWO_STEP_MAX_POSTPONES - after.twoStepPostpones) };
}

export const POSTPONES_USED = `You have already postponed this ${TWO_STEP_MAX_POSTPONES} times. Please turn on two-step sign-in now. It takes about 2 minutes.`;
