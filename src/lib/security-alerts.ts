import "server-only";
import { db } from "./db";
import { describeAudit } from "./audit-text";

/**
 * Security alerts for admins: changes to admin accounts (added, promoted, demoted, deactivated,
 * reactivated, password or email reset) and to an admin's two-step sign-in. They are audit rows
 * written with `alert: true` in their meta, shown to every admin except the one who did it, until
 * that admin dismisses them. A stolen session that adds an admin is then seen by the owner.
 */
const MAX_AGE_MS = 30 * 86_400_000;

export type SecurityAlert = { id: string; sentence: string; at: string };

export async function securityAlertsFor(userId: string, seenAt: Date | null): Promise<SecurityAlert[]> {
  const since = new Date(Math.max(Date.now() - MAX_AGE_MS, seenAt?.getTime() ?? 0));
  const rows = await db.auditLog.findMany({
    where: { createdAt: { gt: since }, meta: { contains: '"alert":true' }, action: { startsWith: "user." }, NOT: { userId } },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { id: true, action: true, entity: true, entityId: true, meta: true, createdAt: true, userId: true, user: { select: { name: true } } },
  });
  if (!rows.length) return [];
  const targetIds = [...new Set(rows.map((r) => r.entityId).filter((v): v is string => !!v))];
  const targets = new Map((await db.user.findMany({ where: { id: { in: targetIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    id: r.id,
    at: r.createdAt.toISOString(),
    sentence: describeAudit(r, { actor: r.user?.name ?? "Someone", user: (r.entityId && targets.get(r.entityId)) || null }).sentence,
  }));
}

export async function dismissSecurityAlerts(userId: string): Promise<void> {
  await db.user.update({ where: { id: userId }, data: { alertsSeenAt: new Date() } });
}
