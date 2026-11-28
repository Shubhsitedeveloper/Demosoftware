import "server-only";
import { db } from "./db";

/**
 * DB-backed usage budget (works across serverless instances), e.g.
 * "20,000 imported rows per hour" or "90 number reveals per hour".
 * Spends `amount` and reports whether the caller is still within `limit`.
 */
export async function spendQuota(key: string, amount: number, limit: number, windowMs: number): Promise<{ ok: boolean; used: number; retryAfter: number }> {
  const now = new Date();
  const fresh = new Date(now.getTime() + windowMs);
  const row = await db.throttle.findUnique({ where: { key } });
  if (!row || row.resetAt <= now) {
    if (amount > limit) return { ok: false, used: 0, retryAfter: 0 };
    await db.throttle.upsert({ where: { key }, create: { key, count: amount, resetAt: fresh }, update: { count: amount, resetAt: fresh } });
    return { ok: true, used: amount, retryAfter: 0 };
  }
  const retryAfter = Math.ceil((row.resetAt.getTime() - now.getTime()) / 1000);
  if (row.count + amount > limit) return { ok: false, used: row.count, retryAfter };
  const next = await db.throttle.update({ where: { key }, data: { count: { increment: amount } }, select: { count: true } });
  return { ok: true, used: next.count, retryAfter };
}
