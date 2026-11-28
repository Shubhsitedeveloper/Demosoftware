/**
 * AuditLog retention: how long ordinary entries are kept. The money ledger no longer reads the audit log
 * (SaleMoneyMove and the sale's own columns hold the history), so old entries can go. Security and compliance
 * records are kept forever: sign-ins, account and role changes, settings, payments, exports, erasures and purges,
 * security alerts, and duplicate-reference notices.
 *
 * AUDIT_RETENTION_MONTHS: months to keep (default 24, at least 6, at most 120); "0" keeps everything.
 */
export const DEFAULT_AUDIT_RETENTION_MONTHS = 24;
export const MIN_AUDIT_RETENTION_MONTHS = 6;
const MAX_MONTHS = 120;

/** Action prefixes that are never pruned. */
export const AUDIT_KEEP_FOREVER = ["user.", "login.", "logout", "settings.", "payout.", "export.", "lead.export", "lead.erase", "lead.purge", "sale.reference_duplicate"];

/** Months to keep, or null for "keep everything". A value that cannot be read falls back to the default. */
export function auditRetentionMonths(raw: string | undefined): number | null {
  const t = String(raw ?? "").trim();
  if (!t) return DEFAULT_AUDIT_RETENTION_MONTHS;
  if (!/^\d+$/.test(t)) return DEFAULT_AUDIT_RETENTION_MONTHS;
  const n = Number(t);
  if (n === 0) return null;
  return Math.min(MAX_MONTHS, Math.max(MIN_AUDIT_RETENTION_MONTHS, n));
}

/** Entries created before this are pruned (calendar months back from `now`, UTC). */
export function auditCutoff(months: number, now = new Date()): Date {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

/** Whether an entry is kept whatever its age. */
export function keptForever(action: string, meta: string | null): boolean {
  return AUDIT_KEEP_FOREVER.some((p) => action.startsWith(p)) || (meta ?? "").includes('"alert":true');
}
