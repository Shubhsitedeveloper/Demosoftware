import "server-only";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { randomToken, sha256 } from "./crypto";
import { clientInfo } from "./request";
import { throttleCheck, throttleClear, throttleFail, throttleCleanup, throttleHit, throttleSlot } from "./throttle";
import { isSecureCookieEnv, LEGACY_SESSION_COOKIE, readSessionToken, SESSION_COOKIE_NAMES, sessionCookieName } from "./session-core";
import type { Role } from "./constants";

const SESSION_DAYS = 7;
const IDLE_HOURS = 72; // signed out after 3 days without use
const TOUCH_MINUTES = 10;
const WINDOW_MS = 15 * 60_000;
const MAX_PER_EMAIL_IP = 5; // wrong passwords from one device for one account
const MAX_PER_IP = 40; // wrong passwords from one device across all accounts
const SLOW_AFTER = 5; // wrong passwords for one account from anywhere: after this every attempt is delayed, never blocked
const SLOW_MS = 3000;

export const secureCookie = () => isSecureCookieEnv(process.env);

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  leaderId: string | null;
  payoutShare: number;
  /** Set by an admin-created account or an admin password reset: the app is closed until they choose their own. */
  mustChangePassword: boolean;
};

export async function hashPassword(pw: string) {
  return bcrypt.hash(pw, 12);
}

export function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return "Password must be at least 10 characters";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "Password must include both letters and numbers";
  return null;
}

export async function createSession(userId: string) {
  const token = randomToken();
  const { ip, userAgent } = await clientInfo();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000);
  await db.session.create({ data: { tokenHash: sha256(token), userId, expiresAt, ip, userAgent } });
  // housekeeping: drop expired sessions and counters
  await Promise.all([db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }), throttleCleanup()]).catch(() => {});
  const jar = await cookies();
  const secure = secureCookie();
  const name = sessionCookieName(secure);
  // __Host- cookie: Secure, Path=/ and no Domain, so a sibling subdomain cannot set or overwrite it.
  jar.set(name, token, { httpOnly: true, secure, sameSite: "lax", path: "/", expires: expiresAt });
  // A session from before the prefix existed would otherwise linger next to the new one.
  if (name !== LEGACY_SESSION_COOKIE && jar.get(LEGACY_SESSION_COOKIE)) jar.delete(LEGACY_SESSION_COOKIE);
}

/** This request's session token (the __Host- cookie, or the older unprefixed one). */
export async function sessionToken(): Promise<string | undefined> {
  const jar = await cookies();
  return readSessionToken((n) => jar.get(n)?.value, secureCookie());
}

/** Hash of this request's session token, "" when signed out. Used to keep the current device when signing out others. */
export async function currentSessionHash(): Promise<string> {
  const token = await sessionToken();
  return token ? sha256(token) : "";
}

export async function destroySession() {
  const jar = await cookies();
  const tokens = SESSION_COOKIE_NAMES.map((n) => jar.get(n)?.value).filter((t): t is string => !!t);
  if (tokens.length) await db.session.deleteMany({ where: { tokenHash: { in: tokens.map(sha256) } } });
  for (const n of SESSION_COOKIE_NAMES) if (jar.get(n)) jar.delete(n);
}

async function loadUser(touch: boolean): Promise<CurrentUser | null> {
  const token = await sessionToken();
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: true },
  });
  if (!session || session.expiresAt < new Date() || !session.user.active) return null;
  const idleMs = Date.now() - session.lastSeenAt.getTime();
  if (idleMs > IDLE_HOURS * 3600_000) {
    await db.session.deleteMany({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  if (touch && idleMs > TOUCH_MINUTES * 60_000) {
    await db.session.updateMany({ where: { id: session.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  }
  const u = session.user;
  return { id: u.id, name: u.name, email: u.email, role: u.role as Role, leaderId: u.leaderId, payoutShare: u.payoutShare, mustChangePassword: u.mustChangePassword };
}

/**
 * Anyone with a valid session, including a user who still has to change their password.
 * Only the change-password page, its action, sign-out and the login page use this directly.
 */
export const getSessionUser = cache(() => loadUser(true));

/** A signed-in user who may use the app (null while a password change is still required). */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const user = await getSessionUser();
  return user && !user.mustChangePassword ? user : null;
});

/** For background polling: reads the session without counting as activity, so an open tab still times out. */
export const getPassiveUser = async () => {
  const user = await loadUser(false);
  return user && !user.mustChangePassword ? user : null;
};

export async function requireUser(roles?: Role[]): Promise<CurrentUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/change-password");
  // A page this role cannot see answers 404 (no hint that it exists), not a 200 redirect.
  if (roles && !roles.includes(user.role)) notFound();
  return user;
}

/** For server actions: throws instead of redirecting. */
export async function actionUser(roles?: Role[]): Promise<CurrentUser> {
  const user = await getSessionUser();
  if (!user) throw new Error("Your session has expired. Please sign in again.");
  if (user.mustChangePassword) throw new Error("Please change your password before continuing.");
  if (roles && !roles.includes(user.role)) throw new Error("You don't have permission to do this");
  return user;
}

export type LoginResult = { ok: true } | { ok: false; error: string };

const GENERIC = "Incorrect email or password";

/** Checks email and password. `twoStep` means the user must still enter a code before a session is created. */
export async function verifyLogin(emailRaw: string, password: string): Promise<{ userId: string; twoStep: boolean } | { error: string }> {
  const email = emailRaw.toLowerCase().trim();
  const { ip } = await clientInfo();
  // Hard blocks apply only to a known device (IP). Without a trustworthy IP we slow guesses down
  // instead, so nobody can lock a colleague (or the owner) out by typing wrong passwords.
  const knownIp = ip !== "direct" && ip !== "unknown";
  const kDevice = `login:${email}:${ip}`;
  const kIp = `loginip:${ip}`;
  const kEmail = `login:${email}`;
  const [a, perIp, b] = await Promise.all([
    knownIp ? throttleCheck(kDevice, MAX_PER_EMAIL_IP) : Promise.resolve({ ok: true, retryAfter: 0 }),
    knownIp ? throttleCheck(kIp, MAX_PER_IP) : Promise.resolve({ ok: true, retryAfter: 0 }),
    throttleCheck(kEmail, SLOW_AFTER),
  ]);
  if (!a.ok || !perIp.ok) {
    const mins = Math.max(1, Math.ceil(Math.max(a.retryAfter, perIp.retryAfter) / 60));
    // Same wording whether or not the account exists.
    return { error: `Too many wrong attempts. Try again in ${mins} ${mins === 1 ? "minute" : "minutes"}.` };
  }
  // Account under attack: from here only one guess every few seconds is checked at all, however many
  // requests arrive at once. The real owner is never locked out, at worst asked to try again.
  if (!b.ok) {
    if (!(await throttleSlot(`loginslot:${email}`, SLOW_MS))) return { error: "Too many sign-in attempts for this account right now. Wait a few seconds and try again." };
    await new Promise((r) => setTimeout(r, 1000));
  }
  const user = await db.user.findUnique({ where: { email } });
  // Always run bcrypt so timing does not reveal whether the account exists.
  const hash = user?.passwordHash ?? "$2b$12$C6UzMDM.H6dfI/f/IKcEeO5Yv1YxhQbZb4GJcWnVZQH0R1P0Qx3zS";
  const ok = await bcrypt.compare(password, hash).catch(() => false);
  if (!user || !ok || !user.active) {
    await Promise.all([
      throttleHit(kEmail, WINDOW_MS),
      ...(knownIp ? [throttleHit(kDevice, WINDOW_MS), throttleHit(kIp, WINDOW_MS)] : []),
    ]);
    return { error: GENERIC };
  }
  const twoStep = !!user.totpSecretEnc;
  await Promise.all([
    throttleClear(kDevice),
    throttleClear(kEmail),
    // With two-step sign-in the login is complete only once the code is accepted.
    twoStep ? Promise.resolve() : db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }),
  ]);
  return { userId: user.id, twoStep };
}

/**
 * Changes the signed-in user's own password: the current password is required, the
 * strength rule applies, and every other session is signed out. Clears a required change.
 */
export async function changeOwnPassword(userId: string, input: { current: string; next: string; confirm: string }): Promise<void> {
  const tKey = `pwchange:${userId}`;
  if (!(await throttleCheck(tKey, 5)).ok) throw new Error("Too many wrong attempts. Try again in a few minutes.");
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user || !(await bcrypt.compare(input.current, user.passwordHash).catch(() => false))) {
    await throttleFail(tKey, WINDOW_MS);
    throw new PasswordError("Current password is incorrect");
  }
  await throttleClear(tKey);
  if (input.next !== input.confirm) throw new Error("The new password and its confirmation do not match");
  if (input.next === input.current) throw new Error("The new password must be different from the current one");
  const problem = passwordProblem(input.next);
  if (problem) throw new Error(problem);
  const mailbox = user.email.split("@")[0].toLowerCase();
  if (mailbox.length >= 4 && input.next.toLowerCase().includes(mailbox)) throw new Error("Password must not contain your email name");
  const keep = await currentSessionHash();
  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(input.next), mustChangePassword: false, passwordChangedAt: new Date() } }),
    db.session.deleteMany({ where: { userId, NOT: { tokenHash: keep } } }),
    db.loginChallenge.deleteMany({ where: { userId } }),
  ]);
}

/** A wrong current password (the caller audits it). */
export class PasswordError extends Error {}
