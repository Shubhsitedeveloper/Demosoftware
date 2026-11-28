import "server-only";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { randomToken, sha256 } from "./crypto";
import { clientInfo } from "./request";
import { throttleClear, throttleCleanup, throttleRelease, throttleSlot, throttleTake } from "./throttle";
import { pruneAuditLog } from "./audit-retention";
import { failureAudit, minutesText } from "./attempts";
import {
  isSecureCookieEnv,
  LEGACY_SESSION_COOKIE,
  readSessionToken,
  REAUTH_REQUIRED,
  recentlyConfirmed,
  SESSION_COOKIE_NAMES,
  sessionCookieName,
  twoStepDeadline,
  twoStepOverdue,
} from "./session-core";
import type { Role } from "./constants";

const SESSION_DAYS = 7;
const IDLE_HOURS = 72; // signed out after 3 days without use
const TOUCH_MINUTES = 10;
const WINDOW_MS = 15 * 60_000;
// Past any of these limits sign-in is slowed down, never blocked: a colleague on the same
// office Wi-Fi (one IP) still gets in with the right password, at worst after a short wait.
const MAX_PER_EMAIL_IP = 5; // tries from one device for one account
const MAX_PER_IP = 40; // tries from one device across all accounts
const SLOW_AFTER = 5; // tries for one account from anywhere
const SLOW_MS = 3000; // when slowed: one password check per account every 3 seconds
const MAX_PW_CHANGE = 5;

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
  /** Admins only, while two-step sign-in is off: the date it becomes required. */
  twoStepDueAt?: Date | null;
  /** Past that date: the app is closed (except two-step setup) until it is turned on. */
  twoStepOverdue?: boolean;
  /** "Remind me tomorrow" presses used since two-step was last on (see TWO_STEP_MAX_POSTPONES). */
  twoStepPostpones?: number;
  /** This request's session row: security alerts from this same session are not shown back to it. */
  sessionId?: string;
};

const TWO_STEP_OVERDUE = "Two-step sign-in is now required for admin accounts. Open Settings and turn it on to continue.";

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
  // Signing in with the password (and code) counts as a fresh "Confirm it's you" for this session.
  await db.session.create({ data: { tokenHash: sha256(token), userId, expiresAt, ip, userAgent, reauthAt: new Date() } });
  // housekeeping: drop expired sessions and counters, and audit entries past their retention (once a day)
  await Promise.all([db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }), throttleCleanup(), pruneAuditLog().catch(() => 0)]).catch(() => {});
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

/** Records a successful "Confirm it's you" on this request's session (opens export, purge and erase for a few minutes). */
export async function markSessionConfirmed(): Promise<void> {
  const token = await sessionToken();
  if (token) await db.session.updateMany({ where: { tokenHash: sha256(token) }, data: { reauthAt: new Date() } });
}

/** Whether this request's session confirmed its password in the last few minutes. */
export async function sessionRecentlyConfirmed(): Promise<boolean> {
  const token = await sessionToken();
  if (!token) return false;
  const s = await db.session.findUnique({ where: { tokenHash: sha256(token) }, select: { reauthAt: true } });
  return recentlyConfirmed(s?.reauthAt, Date.now());
}

/** For export, purge and erase: refuses unless this session confirmed its password in the last few minutes. */
export async function requireRecentAuth(): Promise<void> {
  if (!(await sessionRecentlyConfirmed())) throw new Error(REAUTH_REQUIRED);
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
  const twoStepDueAt = twoStepDeadline(u);
  return {
    id: u.id, name: u.name, email: u.email, role: u.role as Role, leaderId: u.leaderId, payoutShare: u.payoutShare, mustChangePassword: u.mustChangePassword,
    twoStepDueAt, twoStepOverdue: twoStepOverdue(twoStepDueAt, Date.now(), { TWO_STEP_REQUIRED: process.env.TWO_STEP_REQUIRED }),
    twoStepPostpones: u.twoStepPostpones, sessionId: session.id,
  };
}

/**
 * Anyone with a valid session, including a user who still has to change their password.
 * Only the change-password page, its action, sign-out and the login page use this directly.
 */
export const getSessionUser = cache(() => loadUser(true));

/** A signed-in user who may use the app (null while a password change, or an admin's overdue two-step setup, is still required). */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const user = await getSessionUser();
  return user && !user.mustChangePassword && !user.twoStepOverdue ? user : null;
});

/** For background polling: reads the session without counting as activity, so an open tab still times out. */
export const getPassiveUser = async () => {
  const user = await loadUser(false);
  return user && !user.mustChangePassword && !user.twoStepOverdue ? user : null;
};

export async function requireUser(roles?: Role[]): Promise<CurrentUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/change-password");
  if (user.twoStepOverdue) redirect("/two-step-setup");
  // A page this role cannot see answers 404 (no hint that it exists), not a 200 redirect.
  if (roles && !roles.includes(user.role)) notFound();
  return user;
}

/**
 * For server actions: throws instead of redirecting. `allowTwoStepDue` is only for the
 * two-step setup actions, which must keep working once an admin's grace period is over.
 */
export async function actionUser(roles?: Role[], opts: { allowTwoStepDue?: boolean } = {}): Promise<CurrentUser> {
  const user = await getSessionUser();
  if (!user) throw new Error("Your session has expired. Please sign in again.");
  if (user.mustChangePassword) throw new Error("Please change your password before continuing.");
  if (user.twoStepOverdue && !opts.allowTwoStepDue) throw new Error(TWO_STEP_OVERDUE);
  if (roles && !roles.includes(user.role)) throw new Error("You don't have permission to do this");
  return user;
}

export type LoginResult = { ok: true } | { ok: false; error: string };

const GENERIC = "Incorrect email or password";

export type LoginFailure = { error: string; /** write this failure to the audit log */ audit: boolean; throttled: boolean };

/**
 * Checks email and password. `twoStep` means the user must still enter a code before a session is created.
 * Every attempt is counted atomically *before* the password is checked, so a burst of parallel
 * requests cannot slip past the limits; a correct password gives the attempt back.
 */
export async function verifyLogin(emailRaw: string, password: string): Promise<{ userId: string; twoStep: boolean } | LoginFailure> {
  const email = emailRaw.toLowerCase().trim();
  const { ip } = await clientInfo();
  // Device limits apply only with a trustworthy IP; the per-account limit applies always.
  const knownIp = ip !== "direct" && ip !== "unknown";
  const kDevice = `login:${email}:${ip}`;
  const kIp = `loginip:${ip}`;
  const kEmail = `login:${email}`;
  const [perEmail, perDevice, perIp] = await Promise.all([
    throttleTake(kEmail, SLOW_AFTER, WINDOW_MS),
    knownIp ? throttleTake(kDevice, MAX_PER_EMAIL_IP, WINDOW_MS) : Promise.resolve(null),
    knownIp ? throttleTake(kIp, MAX_PER_IP, WINDOW_MS) : Promise.resolve(null),
  ]);
  const counted = failureAudit([
    { count: perEmail.count, limit: SLOW_AFTER },
    perDevice && { count: perDevice.count, limit: MAX_PER_EMAIL_IP },
    perIp && { count: perIp.count, limit: MAX_PER_IP },
  ]);
  // Over a limit: from here only one guess every few seconds is checked for this account, however
  // many requests arrive at once. Nobody is locked out, so wrong guesses from a shared office IP
  // cannot block a colleague who types the right password.
  if (counted.throttled) {
    if (!(await throttleSlot(`loginslot:${email}`, SLOW_MS))) {
      return { error: "Too many sign-in attempts for this account right now. Wait a few seconds and try again.", audit: counted.log, throttled: true };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  const user = await db.user.findUnique({ where: { email } });
  // Always run bcrypt so timing does not reveal whether the account exists.
  const hash = user?.passwordHash ?? "$2b$12$C6UzMDM.H6dfI/f/IKcEeO5Yv1YxhQbZb4GJcWnVZQH0R1P0Qx3zS";
  const ok = await bcrypt.compare(password, hash).catch(() => false);
  if (!user || !ok || !user.active) return { error: GENERIC, audit: counted.log, throttled: counted.throttled };
  const twoStep = !!user.totpSecretEnc;
  await Promise.all([
    throttleClear(kDevice),
    throttleClear(kEmail),
    // The office IP is shared: a correct password gives back its attempt instead of wiping everyone's count.
    knownIp ? throttleRelease(kIp) : Promise.resolve(),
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
  if (!input.current || !input.next || !input.confirm) throw new Error("Fill in all three fields");
  const tKey = `pwchange:${userId}`;
  // Counted before the check (atomically), so parallel requests cannot get extra guesses.
  const gate = await throttleTake(tKey, MAX_PW_CHANGE, WINDOW_MS);
  if (!gate.ok) throw new Error(`Too many wrong attempts. Try again in ${minutesText(gate.retryAfter)}.`);
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user || !(await bcrypt.compare(input.current, user.passwordHash).catch(() => false))) {
    throw new PasswordError("Current password is incorrect", gate.count === 1 || gate.count === MAX_PW_CHANGE);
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

/** A wrong current password. The caller audits it when `audit` is set (first and last allowed try only). */
export class PasswordError extends Error {
  constructor(message: string, readonly audit = true) {
    super(message);
  }
}
