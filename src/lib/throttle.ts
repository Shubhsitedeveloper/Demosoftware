import "server-only";
import { db } from "./db";

/**
 * DB-backed failure counter (works across serverless instances).
 * `check` never increments; call `fail` only on a failed attempt and
 * `clear` on success, so successful logins are never counted.
 */
export async function throttleCheck(key: string, limit: number): Promise<{ ok: boolean; retryAfter: number }> {
  const row = await db.throttle.findUnique({ where: { key } });
  const now = Date.now();
  if (!row || row.resetAt.getTime() <= now) return { ok: true, retryAfter: 0 };
  if (row.count >= limit) return { ok: false, retryAfter: Math.ceil((row.resetAt.getTime() - now) / 1000) };
  return { ok: true, retryAfter: 0 };
}

export async function throttleFail(key: string, windowMs: number): Promise<void> {
  const now = new Date();
  const row = await db.throttle.findUnique({ where: { key } });
  if (!row || row.resetAt <= now) {
    await db.throttle.upsert({ where: { key }, create: { key, count: 1, resetAt: new Date(now.getTime() + windowMs) }, update: { count: 1, resetAt: new Date(now.getTime() + windowMs) } });
  } else {
    await db.throttle.update({ where: { key }, data: { count: { increment: 1 } } });
  }
}

export async function throttleClear(key: string): Promise<void> {
  await db.throttle.deleteMany({ where: { key } });
}

export async function throttleCleanup(): Promise<void> {
  await db.throttle.deleteMany({ where: { resetAt: { lt: new Date() } } });
}
