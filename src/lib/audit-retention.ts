import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "./db";
import { AUDIT_KEEP_FOREVER, auditCutoff, auditRetentionMonths } from "./audit-retention-core";

const LAST_RUN = "auditLog.prunedAt";
const DAY = 86_400_000;
const BATCH = 5000;
const MAX_BATCHES = 20;

/**
 * Deletes ordinary audit entries older than AUDIT_RETENTION_MONTHS (see audit-retention-core.ts), at most once a
 * day and in batches, so a sign-in never waits on a large delete. Returns how many entries were removed.
 */
export async function pruneAuditLog(opts: { now?: Date; force?: boolean } = {}): Promise<number> {
  const months = auditRetentionMonths(process.env.AUDIT_RETENTION_MONTHS);
  if (months == null) return 0;
  const now = opts.now ?? new Date();
  if (!opts.force) {
    const last = await db.setting.findUnique({ where: { key: LAST_RUN } });
    if (last && now.getTime() - Number(last.value) < DAY) return 0;
  }
  await db.setting.upsert({ where: { key: LAST_RUN }, create: { key: LAST_RUN, value: String(now.getTime()) }, update: { value: String(now.getTime()) } });
  const cutoff = auditCutoff(months, now);
  const keep = Prisma.join(AUDIT_KEEP_FOREVER.map((p) => Prisma.sql`a."action" LIKE ${p.replace(/[%_\\]/g, "\\$&") + "%"}`), " OR ");
  let removed = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const n = await db.$executeRaw`
      DELETE FROM "AuditLog" WHERE "id" IN (
        SELECT a."id" FROM "AuditLog" a
        WHERE a."createdAt" < (${cutoff.toISOString()}::timestamptz AT TIME ZONE 'UTC') AND NOT (${keep}) AND COALESCE(a."meta", '') NOT LIKE '%"alert":true%'
        LIMIT ${BATCH}
      )`;
    removed += n;
    if (n < BATCH) break;
  }
  if (removed) console.log(`[audit] pruned ${removed} entries older than ${months} months`);
  return removed;
}
