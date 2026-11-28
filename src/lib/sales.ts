import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "./db";
import { deriveLeadStatus, istMonthKey } from "./sales-core";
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
 * case, no spaces) on both sides: `referenceKey` is kept by a database trigger and
 * is unique, so this is an index lookup and a reference can belong to one sale only.
 */
export async function salesByReference(refs: string[], tx: Tx = db): Promise<{ id: string; ref: string }[]> {
  const want = [...new Set(refs.map(normRef).filter(Boolean))];
  if (!want.length) return [];
  const rows = await tx.sale.findMany({ where: { referenceKey: { in: want } }, select: { id: true, referenceKey: true } });
  return rows.map((r) => ({ id: r.id, ref: r.referenceKey! }));
}

/** A P2002 on the unique reference key: the reference was saved on another sale at the same moment. */
export function isReferenceClash(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") return false;
  const target = (e.meta as { target?: unknown } | undefined)?.target;
  return Array.isArray(target) ? target.includes("referenceKey") : String(target ?? "").includes("referenceKey");
}

/**
 * syncLeadStatus for many leads in one statement (the report import). The same rule
 * as deriveLeadStatus: the best of the lead's sales wins; a closed status clears the
 * follow-up. Leads without sales keep their status.
 */
export async function syncLeadStatuses(leadIds: string[], tx: Tx = db): Promise<void> {
  const ids = [...new Set(leadIds)];
  if (!ids.length) return;
  await tx.$executeRaw`
    UPDATE "Lead" l SET
      "status" = d."derived",
      "nextFollowUpAt" = CASE WHEN d."derived" = ANY(${CLOSED_LEAD_STATUSES as string[]}::text[]) THEN NULL ELSE l."nextFollowUpAt" END,
      "updatedAt" = (now() AT TIME ZONE 'UTC')
    FROM (
      SELECT "leadId",
        CASE WHEN bool_or("status" = 'APPROVED') THEN 'APPROVED'
             WHEN bool_or("status" = 'APPLIED') THEN 'APPLIED'
             WHEN bool_or("status" = 'LINK_SENT') THEN 'LINK_SENT'
             ELSE 'REJECTED' END AS "derived"
      FROM "Sale" WHERE "leadId" = ANY(${ids}::text[]) GROUP BY "leadId"
    ) d
    WHERE l."id" = d."leadId" AND l."status" IS DISTINCT FROM d."derived"`;
}

/**
 * A P2002 on the (leadId, productId, applicationKey) index: a second live sale without a reference for the same
 * customer and card. Re-applications are told apart by their GroMo reference (see Sale.applicationKey).
 */
export function isApplicationClash(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") return false;
  const target = (e.meta as { target?: unknown } | undefined)?.target;
  return Array.isArray(target) ? target.includes("applicationKey") : String(target ?? "").includes("applicationKey");
}

/**
 * The customer's live sale for this card that has no reference yet (at most one; a rejected sale without a
 * reference is closed history and never counts). This is the sale a link reminder, "mark applied" and a report
 * row without a reference belong to. Sales WITH a reference are separate applications (re-applications).
 */
export async function unreferencedSale(leadId: string, productId: string, tx: Tx = db) {
  return tx.sale.findUnique({ where: { leadId_productId_applicationKey: { leadId, productId, applicationKey: "" } }, select: { id: true, status: true, reference: true } });
}

