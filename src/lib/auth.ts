import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { randomToken, sha256 } from "./crypto";
import { clientInfo } from "./request";
import { throttleCheck, throttleClear, throttleFail, throttleCleanup, throttleHit, throttleSlot } from "./throttle";
import type { Role } from "./constants";

export const SESSION_COOKIE = "gcrm_session";
const SESSION_DAYS = 7;
const IDLE_HOURS = 72; // signed out after 3 days without use
const TOUCH_MINUTES = 10;
const WINDOW_MS = 15 * 60_000;
const MAX_PER_EMAIL_IP = 5; // wrong passwords from one device for one account
const MAX_PER_IP = 40; // wrong passwords from one device across all accounts
const SLOW_AFTER = 5; // wrong passwords for one account from anywhere: after this every attempt is delayed, never blocked
const SLOW_MS = 3000;

const secureCookie = () => (process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === "true" : process.env.NODE_ENV === "production");

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  leaderId: string | null;
  payoutShare: number;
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
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: secureCookie(),
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: sha256(token) } });
  jar.delete(SESSION_COOKIE);
}

async function loadUser(touch: boolean): Promise<CurrentUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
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
  return { id: u.id, name: u.name, email: u.email, role: u.role as Role, leaderId: u.leaderId, payoutShare: u.payoutShare };
}

export const getCurrentUser = cache(() => loadUser(true));

/** For background polling: reads the session without counting as activity, so an open tab still times out. */
export const getPassiveUser = () => loadUser(false);

export async function requireUser(roles?: Role[]): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (roles && !roles.includes(user.role)) redirect("/dashboard?denied=1");
  return user;
}

/** For server actions: throws instead of redirecting. */
export async function actionUser(roles?: Role[]): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new Error("Your session has expired. Please sign in again.");
  if (roles && !roles.includes(user.role)) throw new Error("You don't have permission to do this");
  return user;
}

export type LoginResult = { ok: true } | { ok: false; error: string };

const GENERIC = "Incorrect email or password";

export async function verifyLogin(emailRaw: string, password: string): Promise<{ userId: string } | { error: string }> {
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
  await Promise.all([
    throttleClear(kDevice),
    throttleClear(kEmail),
    db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }),
  ]);
  return { userId: user.id };
}
