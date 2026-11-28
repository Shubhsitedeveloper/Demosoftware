import type { LeadStatus, SaleStatus } from "./constants";

/** Agent's share of a GroMo payout, in whole rupees. */
export function computeAgentPayout(earning: number, sharePercent: number): number {
  const share = Math.max(0, Math.min(100, sharePercent));
  return Math.round((Math.max(0, earning) * share) / 100);
}

/**
 * A lead's pipeline status comes from the BEST of all its sales, never from
 * whichever sale was edited last. Returns null when the lead has no sales
 * (then the manually-set status stands).
 */
export function deriveLeadStatus(saleStatuses: readonly string[]): LeadStatus | null {
  if (!saleStatuses.length) return null;
  if (saleStatuses.includes("APPROVED")) return "APPROVED";
  if (saleStatuses.includes("APPLIED")) return "APPLIED";
  if (saleStatuses.includes("LINK_SENT")) return "LINK_SENT";
  return "REJECTED"; // every sale was rejected
}

export type SaleMoney = { status: SaleStatus; earning: number; agentPayout: number; appliedAt: Date | null; decidedAt: Date | null };

/**
 * The single place that decides what a sale's money and dates look like after
 * a status change. `earning` is only meaningful for APPROVED.
 */
export function nextSaleState(
  current: { status: string; earning: number; appliedAt: Date | null; decidedAt: Date | null },
  next: SaleStatus,
  opts: { commission: number; sharePercent: number; earning?: number | null; lastEarning?: number | null; now?: Date },
): SaleMoney {
  const now = opts.now ?? new Date();
  if (next === "APPROVED") {
    // explicit amount > amount already on the sale > amount it had before a reversal > card's standard commission
    const earning =
      opts.earning != null ? Math.max(0, Math.round(opts.earning))
      : current.status === "APPROVED" && current.earning > 0 ? current.earning
      : opts.lastEarning != null && opts.lastEarning > 0 ? opts.lastEarning
      : opts.commission;
    return {
      status: next,
      earning,
      agentPayout: computeAgentPayout(earning, opts.sharePercent),
      appliedAt: current.appliedAt ?? now,
      decidedAt: current.status === "APPROVED" ? (current.decidedAt ?? now) : now,
    };
  }
  return {
    status: next,
    earning: 0,
    agentPayout: 0,
    appliedAt: next === "LINK_SENT" ? null : (current.appliedAt ?? now),
    decidedAt: next === "REJECTED" ? (current.status === "REJECTED" ? (current.decidedAt ?? now) : now) : null,
  };
}

/** Share % used for a sale's owner. Admin-owned sales are direct agency sales: the agency keeps 100%. */
export function shareFor(owner: { role: string; payoutShare: number }): number {
  return owner.role === "ADMIN" ? 0 : owner.payoutShare;
}

/** Earning a non-admin may record: never more than the card's standard commission. */
export function capEarning(earning: number, commission: number, isAdmin: boolean): number {
  const e = Math.max(0, Math.round(earning));
  return isAdmin ? e : Math.min(e, Math.max(0, commission));
}

/** Balance for a month. Negative `due` is shown as `overpaid` (e.g. after a sale was reversed). */
export function payoutBalance(share: number, paid: number): { due: number; overpaid: number } {
  const d = share - paid;
  return { due: Math.max(0, d), overpaid: Math.max(0, -d) };
}

/** "₹2,000 × 70%" style share actually applied on a sale (derived from stored amounts). */
export function appliedSharePercent(earning: number, agentPayout: number): number {
  return earning > 0 ? Math.round((agentPayout / earning) * 100) : 0;
}

/**
 * Would removing `saleShare` from a month's earned total leave the agent paid
 * more than they earned? Returns the rupees to recover, 0 when safe.
 */
export function clawbackAmount(monthShare: number, monthPaid: number, saleShare: number): number {
  return Math.max(0, monthPaid - (monthShare - saleShare));
}
