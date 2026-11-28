import "server-only";
import { db } from "./db";
import { describeAudit } from "./audit-text";
import { getSessionUser } from "./auth";
import { clientInfo } from "./request";
import { approxIp, deviceName } from "./device";

/**
 * Security alerts for admins: changes to admin accounts (added, promoted, demoted, deactivated,
 * reactivated, password or email reset, two-step postponed) and to an admin's two-step sign-in.
 * They are audit rows written with `alert: true` in their meta, shown to every admin until that
 * admin dismisses them, except to the one session that made the change.
 *
 * The session matters, not the person: someone who has the owner's password and signs in on their
 * own phone acts *as the owner*, so hiding alerts from "the actor" would hide them from the owner.
 * audit() therefore stamps every alert with the session id and the device it came from
 * (`alertSource`), and the owner's other devices see it, with the device and approximate IP.
 */
const MAX_AGE_MS = 30 * 86_400_000;
const SHOW = 5;

export type SecurityAlert = {
  id: string;
  sentence: string;
  at: string;
  /** "Chrome on Android, near IP 49.36.12.x" when known. */
  from: string | null;
  /** Made with this admin's own account, from another device. */
  ownAccount: boolean;
};

/** Added to the meta of every alert row by audit(): which session and device made the change. */
export async function alertSource(): Promise<{ session?: string; device: string }> {
  const [user, info] = await Promise.all([getSessionUser().catch(() => null), clientInfo().catch(() => ({ ip: "", userAgent: "" }))]);
  return { ...(user?.sessionId ? { session: user.sessionId } : {}), device: deviceName(info.userAgent) };
}

const safeId = (v: string | undefined) => (v && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : undefined);

export async function securityAlertsFor(userId: string, seenAt: Date | null, sessionId?: string): Promise<SecurityAlert[]> {
  const since = new Date(Math.max(Date.now() - MAX_AGE_MS, seenAt?.getTime() ?? 0));
  const sid = safeId(sessionId);
  const rows = await db.auditLog.findMany({
    where: {
      createdAt: { gt: since },
      meta: { contains: '"alert":true' },
      action: { startsWith: "user." },
      OR: [
        { userId: null },
        { userId: { not: userId } },
        // Your own account, from a session other than this one. (Older rows without a session
        // stamp were made before this check existed and stay hidden from their actor.)
        ...(sid ? [{ userId, AND: [{ meta: { contains: '"session":"' } }, { NOT: { meta: { contains: `"session":"${sid}"` } } }] }] : []),
      ],
    },
    orderBy: { createdAt: "desc" },
    take: SHOW,
    select: { id: true, action: true, entity: true, entityId: true, meta: true, ip: true, createdAt: true, userId: true, user: { select: { name: true } } },
  });
  if (!rows.length) return [];
  const targetIds = [...new Set(rows.map((r) => r.entityId).filter((v): v is string => !!v))];
  const targets = new Map((await db.user.findMany({ where: { id: { in: targetIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((r) => {
    let device: string | null = null;
    try {
      const m = JSON.parse(r.meta ?? "{}") as { device?: unknown };
      if (typeof m.device === "string" && m.device) device = m.device.slice(0, 60);
    } catch {
      /* an unreadable meta only loses the device line */
    }
    const near = approxIp(r.ip);
    const from = [device, near && `near IP ${near}`].filter(Boolean).join(", ") || null;
    return {
      id: r.id,
      at: r.createdAt.toISOString(),
      from,
      ownAccount: r.userId === userId,
      sentence: describeAudit(r, { actor: r.user?.name ?? "Someone", user: (r.entityId && targets.get(r.entityId)) || null }).sentence,
    };
  });
}

export async function dismissSecurityAlerts(userId: string): Promise<void> {
  await db.user.update({ where: { id: userId }, data: { alertsSeenAt: new Date() } });
}
