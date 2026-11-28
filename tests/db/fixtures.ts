/** Test data helpers. Every record gets a random suffix, so tests never collide inside the shared test schema. */
import { randomBytes, randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { randomToken, sha256 } from "@/lib/crypto";
import { createLead } from "@/lib/leads";
import { LEGACY_SESSION_COOKIE } from "@/lib/session-core";
import type { CurrentUser } from "@/lib/auth";
import type { Role } from "@/lib/constants";
import { setCookie } from "./request";
import { applyReport, previewReport, type ReportOptions, type ReportRow } from "@/app/(app)/sales/import/actions";

export const uid = () => randomBytes(4).toString("hex");

/** A valid, random Indian mobile number (starts with 9, ten digits). */
export const freshPhone = () => `9${String(randomBytes(4).readUInt32BE() % 1_000_000_000).padStart(9, "0")}`;

export async function makeUser(role: Role, extra: { leaderId?: string; payoutShare?: number; mustChangePassword?: boolean; passwordHash?: string } = {}) {
  const u = await db.user.create({
    data: {
      name: `${role.toLowerCase()} ${uid()}`,
      email: `${role.toLowerCase()}-${uid()}@example.invalid`,
      passwordHash: extra.passwordHash ?? "unused",
      role,
      leaderId: extra.leaderId ?? null,
      payoutShare: extra.payoutShare ?? 70,
      mustChangePassword: extra.mustChangePassword ?? false,
    },
  });
  return u;
}

export const asCurrent = (u: Awaited<ReturnType<typeof makeUser>>): CurrentUser => ({
  id: u.id, name: u.name, email: u.email, role: u.role as Role, leaderId: u.leaderId, payoutShare: u.payoutShare, mustChangePassword: u.mustChangePassword,
});

/** Signs the fake request in as this user (a real session row and the plain-http cookie). */
export async function signInAs(userId: string): Promise<string> {
  const token = randomToken();
  await db.session.create({ data: { tokenHash: sha256(token), userId, expiresAt: new Date(Date.now() + 86_400_000) } });
  setCookie(LEGACY_SESSION_COOKIE, token);
  return token;
}

export async function makeProduct(commission = 2000) {
  return db.product.create({ data: { name: `Card ${uid()}`, bank: `Bank${uid()}`, commission } });
}

export async function makeLead(by: CurrentUser, assignedToId: string | null, phone = freshPhone()) {
  const r = await createLead({ name: `Customer ${uid()}`, phone, assignedToId }, by, false);
  if (!r.ok) throw new Error(`createLead failed: ${r.reason}`);
  return { id: r.id, phone };
}

export const requestKey = () => randomUUID();

/** What the import screen does: preview the file, then apply exactly that preview (its fingerprint). */
export async function applyAsPreviewed(rows: ReportRow[], options: ReportOptions = {}) {
  const p = await previewReport(rows, options);
  if (!p.ok) return p;
  return applyReport(rows, options, p.data.fingerprint);
}
