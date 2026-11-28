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

/**
 * Atomic "count this failure" (one statement, safe under concurrent requests).
 * Returns the count inside the current window after this hit.
 */
export async function throttleHit(key: string, windowMs: number): Promise<number> {
  const resetAt = new Date(Date.now() + windowMs);
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "Throttle" ("key", "count", "resetAt") VALUES (${key}, 1, ${resetAt})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "Throttle"."resetAt" <= NOW() THEN 1 ELSE "Throttle"."count" + 1 END,
      "resetAt" = CASE WHEN "Throttle"."resetAt" <= NOW() THEN ${resetAt} ELSE "Throttle"."resetAt" END
    RETURNING "count"`;
  return Number(rows[0]?.count ?? 1);
}

/**
 * One attempt per `ms` for a key: returns true when this request got the slot.
 * Used to cap guessing speed on an account when the caller's IP cannot be trusted.
 */
export async function throttleSlot(key: string, ms: number): Promise<boolean> {
  const until = new Date(Date.now() + ms);
  const rows = await db.$queryRaw<{ key: string }[]>`
    INSERT INTO "Throttle" ("key", "count", "resetAt") VALUES (${key}, 1, ${until})
    ON CONFLICT ("key") DO UPDATE SET "resetAt" = ${until}
    WHERE "Throttle"."resetAt" <= NOW()
    RETURNING "key"`;
  return rows.length > 0;
}
