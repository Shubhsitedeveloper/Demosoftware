import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import type { CurrentUser } from "./auth";

/** Row-level scope: which users' data can this user see? null = everyone. */
export async function visibleUserIds(user: CurrentUser): Promise<string[] | null> {
  if (user.role === "ADMIN") return null;
  if (user.role === "TEAM_LEADER") {
    const members = await db.user.findMany({ where: { leaderId: user.id }, select: { id: true } });
    return [user.id, ...members.map((m) => m.id)];
  }
  return [user.id];
}

export async function leadScope(user: CurrentUser): Promise<Prisma.LeadWhereInput> {
  const ids = await visibleUserIds(user);
  if (ids === null) return {};
  if (user.role === "TEAM_LEADER") return { OR: [{ assignedToId: { in: ids } }, { assignedToId: null }] };
  return { assignedToId: { in: ids } };
}

export async function saleScope(user: CurrentUser): Promise<Prisma.SaleWhereInput> {
  const ids = await visibleUserIds(user);
  return ids === null ? {} : { userId: { in: ids } };
}

export async function canAccessLead(user: CurrentUser, leadId: string) {
  const scope = await leadScope(user);
  const lead = await db.lead.findFirst({ where: { AND: [{ id: leadId }, scope] }, select: { id: true } });
  return !!lead;
}

export const canSeeFullPhone = (u: CurrentUser) => u.role === "ADMIN";
export const canExport = (u: CurrentUser) => u.role === "ADMIN";
export const canManage = (u: CurrentUser) => u.role === "ADMIN" || u.role === "TEAM_LEADER";
