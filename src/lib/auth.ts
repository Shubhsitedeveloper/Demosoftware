import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { randomToken, sha256 } from "./crypto";
import { clientInfo } from "./request";
import type { Role } from "./constants";

export const SESSION_COOKIE = "gcrm_session";
const SESSION_DAYS = 7;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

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
  if (pw.length < 10) return "Password kam se kam 10 characters ka hona chahiye";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "Password mein letters aur numbers dono hone chahiye";
  return null;
}

export async function createSession(userId: string) {
  const token = randomToken();
  const { ip, userAgent } = await clientInfo();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000);
  await db.session.create({ data: { tokenHash: sha256(token), userId, expiresAt, ip, userAgent } });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.COOKIE_SECURE === "true",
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

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: true },
  });
  if (!session || session.expiresAt < new Date() || !session.user.active) return null;
  const u = session.user;
  return { id: u.id, name: u.name, email: u.email, role: u.role as Role, leaderId: u.leaderId, payoutShare: u.payoutShare };
});

export async function requireUser(roles?: Role[]): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (roles && !roles.includes(user.role)) redirect("/dashboard?denied=1");
  return user;
}

/** For server actions: throws instead of redirecting. */
export async function actionUser(roles?: Role[]): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new Error("Session khatam ho gaya, dobara login karein");
  if (roles && !roles.includes(user.role)) throw new Error("Aapko ye karne ki permission nahi hai");
  return user;
}

export type LoginResult = { ok: true } | { ok: false; error: string };

export async function verifyLogin(email: string, password: string): Promise<{ userId: string } | { error: string }> {
  const user = await db.user.findUnique({ where: { email: email.toLowerCase().trim() } });
  // Constant-ish time: always run bcrypt
  const hash = user?.passwordHash ?? "$2a$12$CwTycUXWue0Thq9StjUM0uJ8.EXAMPLEHASHPADDINGxxxxxxxxxx";
  if (user?.lockedUntil && user.lockedUntil > new Date()) {
    return { error: `Account ${LOCK_MINUTES} minute ke liye lock hai. Baad mein try karein.` };
  }
  const ok = await bcrypt.compare(password, hash).catch(() => false);
  if (!user || !ok || !user.active) {
    if (user) {
      const failed = user.failedLogins + 1;
      await db.user.update({
        where: { id: user.id },
        data: {
          failedLogins: failed >= MAX_FAILED ? 0 : failed,
          lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60000) : null,
        },
      });
    }
    return { error: "Email ya password galat hai" };
  }
  await db.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
  return { userId: user.id };
}
