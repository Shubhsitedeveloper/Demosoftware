import "server-only";
import { db } from "./db";

/**
 * DB-backed attempt counters (work across serverless instances).
 *
 * Limits on guesses use `throttleTake`: it counts the attempt and reads the new
 * count in one statement *before* the guess is checked, so parallel requests
 * cannot all pass a "count < limit" check at once. On success the caller clears
 * the key (or `throttleRelease`s a shared one). `throttleCheck` only reads.
 */
export async function throttleCheck(key: string, limit: number): Promise<{ ok: boolean; retryAfter: number }> {
  const row = await db.throttle.findUnique({ where: { key } });
  const now = Date.now();
  if (!row || row.resetAt.getTime() <= now) return { ok: true, retryAfter: 0 };
  if (row.count >= limit) return { ok: false, retryAfter: Math.ceil((row.resetAt.getTime() - now) / 1000) };
  return { ok: true, retryAfter: 0 };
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

export type Take = { ok: boolean; count: number; retryAfter: number };

/**
 * Atomically counts one attempt in the window and says whether it is within `limit`.
 * However many requests arrive at once, at most `limit` of them get ok=true per window.
 */
export async function throttleTake(key: string, limit: number, windowMs: number): Promise<Take> {
  const resetAt = new Date(Date.now() + windowMs);
  const rows = await db.$queryRaw<{ count: number; resetAt: Date }[]>`
    INSERT INTO "Throttle" ("key", "count", "resetAt") VALUES (${key}, 1, ${resetAt})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "Throttle"."resetAt" <= NOW() THEN 1 ELSE "Throttle"."count" + 1 END,
      "resetAt" = CASE WHEN "Throttle"."resetAt" <= NOW() THEN ${resetAt} ELSE "Throttle"."resetAt" END
    RETURNING "count", "resetAt"`;
  const count = Number(rows[0]?.count ?? 1);
  const until = rows[0]?.resetAt ? new Date(rows[0].resetAt).getTime() : resetAt.getTime();
  const ok = count <= limit;
  return { ok, count, retryAfter: ok ? 0 : Math.max(1, Math.ceil((until - Date.now()) / 1000)) };
}

/** Gives back one attempt taken with `throttleTake` (for a shared key, such as an IP, after a success). */
export async function throttleRelease(key: string): Promise<void> {
  await db.throttle.updateMany({ where: { key, count: { gt: 0 } }, data: { count: { decrement: 1 } } });
}
