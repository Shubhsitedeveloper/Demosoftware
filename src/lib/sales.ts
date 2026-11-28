import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { deriveLeadStatus } from "./sales-core";
import { CLOSED_LEAD_STATUSES } from "./constants";
import { monthRange } from "./format";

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

/** Sum of non-voided payouts already made to a user for a month. */
export async function paidInMonth(userId: string, month: string, tx: Tx = db): Promise<number> {
  const r = await tx.payout.aggregate({ where: { userId, month, voidedAt: null }, _sum: { amount: true } });
  return r._sum.amount ?? 0;
}

/** IST month key (YYYY-MM) of a date. */
export function monthKeyOf(d: Date): string {
  const ist = new Date(d.getTime() + 330 * 60000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Agent share earned (approved sales by decision date) in a month. */
export async function shareInMonth(userId: string, month: string, tx: Tx = db): Promise<number> {
  const { start, end } = monthRange(month);
  const r = await tx.sale.aggregate({ where: { userId, status: "APPROVED", decidedAt: { gte: start, lt: end } }, _sum: { agentPayout: true } });
  return r._sum.agentPayout ?? 0;
}

/**
 * The GroMo payout a sale had before it was last reversed, so re-approving it
 * restores the real amount instead of the card's default commission.
 */
export async function lastApprovedEarning(saleId: string, tx: Tx = db): Promise<number | null> {
  const logs = await tx.auditLog.findMany({
    where: { entity: "sale", entityId: saleId, action: { in: ["sale.status", "sale.report"] } },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { meta: true },
  });
  for (const l of logs) {
    try {
      const m = JSON.parse(l.meta ?? "{}") as { previousEarning?: unknown };
      if (typeof m.previousEarning === "number" && m.previousEarning > 0) return m.previousEarning;
    } catch {
      /* ignore unreadable meta */
    }
  }
  return null;
}

/**
 * Open applications (Link Sent / Applied) follow the lead to its new owner, so the
 * agent who finishes the sale is the one who sees it and is paid for it. Decided
 * sales stay with whoever earned them. Returns how many sales moved.
 */
export async function moveOpenSales(leadIds: string[], toUserId: string | null, tx: Tx = db): Promise<number> {
  if (!toUserId || !leadIds.length) return 0;
  const res = await tx.sale.updateMany({
    where: { leadId: { in: leadIds }, status: { in: ["LINK_SENT", "APPLIED"] }, NOT: { userId: toUserId } },
    data: { userId: toUserId },
  });
  return res.count;
}
