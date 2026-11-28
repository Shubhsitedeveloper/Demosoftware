import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "./db";
import { deriveLeadStatus, istMonthKey, lastApprovalFromMeta } from "./sales-core";
import { CLOSED_LEAD_STATUSES } from "./constants";
import { normRef } from "./gromo-report";

type Tx = Prisma.TransactionClient | typeof db;

/** Recompute Lead.status from all of its sales. Call after ANY sale change. */
export async function syncLeadStatus(leadId: string, tx: Tx = db): Promise<void> {
  const [lead, sales] = await Promise.all([
    tx.lead.findUnique({ where: { id: leadId }, select: { status: true } }),
    tx.sale.findMany({ where: { leadId }, select: { status: true } }),
  ]);
  if (!lead) return;
  const derived = deriveLeadStatus(sales.map((s) => s.status));
  if (!derived || derived === lead.status) return;
  await tx.lead.update({
    where: { id: leadId },
    data: { status: derived, ...((CLOSED_LEAD_STATUSES as string[]).includes(derived) ? { nextFollowUpAt: null } : {}) },
  });
}

/** IST month key (YYYY-MM) of a date. */
export const monthKeyOf = istMonthKey;

export type LastApproval = { earning: number | null; decidedAt: Date | null };

/**
 * What each sale looked like when it was last approved, before a reversal: the
 * GroMo payout it had (so re-approving restores the real amount instead of the
 * card's default commission) and its earliest approval date (so the earning goes
 * back to the month it was first counted in). One query for any number of sales.
 */
export async function lastApprovals(saleIds: string[], tx: Tx = db): Promise<Map<string, LastApproval>> {
  const out = new Map<string, LastApproval>();
  if (!saleIds.length) return out;
  const logs = await tx.auditLog.findMany({
    where: { entity: "sale", entityId: { in: saleIds }, action: { in: ["sale.status", "sale.report", "sale.report_create"] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { entityId: true, meta: true },
  });
  const by = new Map<string, (string | null)[]>();
  for (const l of logs) if (l.entityId) by.set(l.entityId, [...(by.get(l.entityId) ?? []), l.meta]);
  for (const [id, metas] of by) out.set(id, lastApprovalFromMeta(metas));
  return out;
}

export async function lastApproval(saleId: string, tx: Tx = db): Promise<LastApproval> {
  return (await lastApprovals([saleId], tx)).get(saleId) ?? { earning: null, decidedAt: null };
}

/**
 * Open applications (Link Sent / Applied) follow the lead to its new owner, so the
 * agent who finishes the sale is the one who sees it and is paid for it. Decided
 * sales stay with whoever earned them. Returns how many sales moved.
 *
 * A moved sale is counted for its new owner from the day it moved: links sent and
 * applications are counted by date, so keeping the old dates would credit the new
 * owner with work in a month they did not own it (and in a month that may already
 * be closed). The previous owner's history for that month loses the sale either way.
 */
export async function moveOpenSales(leadIds: string[], toUserId: string | null, tx: Tx = db, now = new Date()): Promise<number> {
  if (!toUserId || !leadIds.length) return 0;
  const where = { leadId: { in: leadIds }, status: { in: ["LINK_SENT", "APPLIED"] }, NOT: { userId: toUserId } };
  // Applied sales first (they need a new applied date too); the second statement no longer sees them.
  const applied = await tx.sale.updateMany({ where: { ...where, status: "APPLIED" }, data: { userId: toUserId, sentAt: now, appliedAt: now } });
  const sent = await tx.sale.updateMany({ where: { ...where, status: "LINK_SENT" }, data: { userId: toUserId, sentAt: now, appliedAt: null } });
  return applied.count + sent.count;
}

/**
 * Sales holding any of these GroMo references, compared in one spelling (upper
 * case, no spaces) on both sides, so a reference typed "grm 123" years ago still
 * clashes with "GRM123". New references are always written in that spelling.
 */
export async function salesByReference(refs: string[], tx: Tx = db): Promise<{ id: string; ref: string }[]> {
  const want = [...new Set(refs.map(normRef).filter(Boolean))];
  if (!want.length) return [];
  return tx.$queryRaw<{ id: string; ref: string }[]>(
    Prisma.sql`SELECT "id", upper(regexp_replace("reference", '\\s+', '', 'g')) AS "ref" FROM "Sale"
      WHERE "reference" IS NOT NULL AND upper(regexp_replace("reference", '\\s+', '', 'g')) = ANY(${want}::text[])`,
  );
}
