import "server-only";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { blindIndex, decrypt, encrypt, randomToken, sha256 } from "./crypto";
import { secureCookie } from "./auth";
import { challengeCookieName, HOST_CHALLENGE_COOKIE, LEGACY_CHALLENGE_COOKIE, safeNextPath } from "./session-core";
import { throttleCheck, throttleClear, throttleFail, throttleHit } from "./throttle";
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
const MAX_TRIES_PER_USER = 10; // wrong codes per account in 15 minutes, across challenges
const WINDOW_MS = 15 * 60_000;
const ISSUER = "GroMo CRM";

const recoveryHash = (normalized: string) => blindIndex(`recovery:${normalized}`);
const secretOf = (enc: string) => base32Decode(decrypt(enc));

function minutesText(seconds: number) {
  const mins = Math.max(1, Math.ceil(seconds / 60));
  return `${mins} ${mins === 1 ? "minute" : "minutes"}`;
}

async function readChallengeToken() {
  const jar = await cookies();
  return jar.get(HOST_CHALLENGE_COOKIE)?.value ?? jar.get(LEGACY_CHALLENGE_COOKIE)?.value;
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
  | { ok: false; error: string; restart?: boolean; userId?: string };

/** Accepts a fresh 6-digit code (each code works once) or an unused recovery code. */
export async function completeChallenge(code: string): Promise<ChallengeResult> {
  const pending = await pendingChallenge();
  if (!pending) {
    await clearChallengeCookie();
    return { ok: false, restart: true, error: "Your sign-in timed out. Enter your email and password again." };
  }
  const tKey = `totp:${pending.userId}`;
  const gate = await throttleCheck(tKey, MAX_TRIES_PER_USER);
  if (!gate.ok) return { ok: false, userId: pending.userId, error: `Too many wrong codes. Try again in ${minutesText(gate.retryAfter)}.` };

  const user = await db.user.findUniqueOrThrow({ where: { id: pending.userId } });
  const accepted = await acceptCode(user, code);
  if (!accepted) {
    await Promise.all([
      db.loginChallenge.update({ where: { id: pending.id }, data: { attempts: { increment: 1 } } }),
      throttleHit(tKey, WINDOW_MS),
    ]);
    return { ok: false, userId: pending.userId, error: "That code is not right. Check that the time on your phone is correct and try again." };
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

/** Step 1: a new secret, kept aside (encrypted) until the user proves their app shows the right code. */
export async function beginSetup(userId: string): Promise<{ secret: string; uri: string }> {
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, totpEnabledAt: true } });
  if (u.totpEnabledAt) throw new Error("Two-step sign-in is already on");
  const secret = generateTotpSecret();
  await db.user.update({ where: { id: userId }, data: { totpPendingEnc: encrypt(secret) } });
  return { secret, uri: otpauthUri(ISSUER, u.email, secret) };
}

async function guard(key: string) {
  const gate = await throttleCheck(key, 5);
  if (!gate.ok) throw new Error(`Too many wrong codes. Try again in ${minutesText(gate.retryAfter)}.`);
}

/** Step 2: the code from the app turns it on. Returns the recovery codes, shown once. */
export async function confirmSetup(userId: string, code: string): Promise<string[]> {
  const key = `totpsetup:${userId}`;
  await guard(key);
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { totpPendingEnc: true, totpEnabledAt: true } });
  if (u.totpEnabledAt) throw new Error("Two-step sign-in is already on");
  if (!u.totpPendingEnc) throw new Error("Start the setup again");
  const step = verifyTotp(secretOf(u.totpPendingEnc), code, Date.now());
  if (step === null) {
    await throttleFail(key, WINDOW_MS);
    throw new Error("That code is not right. Check that you added the key correctly and that the time on your phone is correct.");
  }
  await throttleClear(key);
  const codes = generateRecoveryCodes();
  await db.user.update({
    where: { id: userId },
    data: {
      totpSecretEnc: u.totpPendingEnc,
      totpPendingEnc: null,
      totpEnabledAt: new Date(),
      totpLastStep: step,
      recoveryCodes: codes.map((c) => recoveryHash(normalizeRecoveryCode(c))),
    },
  });
  return codes;
}

async function requireValidCode(userId: string, code: string, key: string) {
  await guard(key);
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, totpSecretEnc: true, totpLastStep: true, recoveryCodes: true } });
  if (!u.totpSecretEnc) throw new Error("Two-step sign-in is not on");
  if (!(await acceptCode(u, code))) {
    await throttleFail(key, WINDOW_MS);
    throw new Error("That code is not right");
  }
  await throttleClear(key);
}

/** New recovery codes replace all old ones. Needs a current code from the app (or a recovery code). */
export async function regenerateRecoveryCodes(userId: string, code: string): Promise<string[]> {
  await requireValidCode(userId, code, `totpmanage:${userId}`);
  const codes = generateRecoveryCodes();
  await db.user.update({ where: { id: userId }, data: { recoveryCodes: codes.map((c) => recoveryHash(normalizeRecoveryCode(c))) } });
  return codes;
}

/** Turning it off needs both the password and a code, so a stolen session alone cannot do it. */
export async function disableTwoStep(userId: string, password: string, code: string): Promise<void> {
  const key = `totpmanage:${userId}`;
  await guard(key);
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
  if (!(await bcrypt.compare(password, u.passwordHash).catch(() => false))) {
    await throttleFail(key, WINDOW_MS);
    throw new Error("Password is incorrect");
  }
  await requireValidCode(userId, code, key);
  await clearTwoStep(userId);
}

/** Removes two-step sign-in (also used by an admin for a colleague who lost their phone and codes). */
export async function clearTwoStep(userId: string): Promise<void> {
  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { totpSecretEnc: null, totpPendingEnc: null, totpEnabledAt: null, totpLastStep: null, recoveryCodes: [] } }),
    db.loginChallenge.deleteMany({ where: { userId } }),
  ]);
}
