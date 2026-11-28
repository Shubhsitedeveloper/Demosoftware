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

export type SaleStateOptions = {
  commission: number;
  sharePercent: number;
  /** Amount typed by a person or read from the report. Wins over everything else. */
  earning?: number | null;
  /** GroMo payout the sale had before it was last reversed. */
  lastEarning?: number | null;
  /** Earliest date the sale was approved before it was reversed. */
  lastApprovedAt?: Date | null;
  /** Date given by the GroMo report for this change (calendar day of the decision). */
  date?: Date | null;
  now?: Date;
};

/**
 * The single place that decides what a sale's money and dates look like after
 * a status change. `earning` is only meaningful for APPROVED.
 *
 * DATE RULE: a decision is dated by the report when it says so. A sale that is
 * approved again after a reversal goes back to its earliest approval date, so its
 * earning returns to the month it was first counted in instead of moving silently
 * into the current month.
 */
export function nextSaleState(
  current: { status: string; earning: number; appliedAt: Date | null; decidedAt: Date | null },
  next: SaleStatus,
  opts: SaleStateOptions,
): SaleMoney {
  const now = opts.now ?? new Date();
  const at = opts.date ?? now;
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
      appliedAt: current.appliedAt ?? at,
      decidedAt: current.status === "APPROVED" ? (current.decidedAt ?? at) : (opts.date ?? opts.lastApprovedAt ?? now),
    };
  }
  return {
    status: next,
    earning: 0,
    agentPayout: 0,
    appliedAt: next === "LINK_SENT" ? null : (current.appliedAt ?? at),
    decidedAt: next === "REJECTED" ? (current.status === "REJECTED" ? (current.decidedAt ?? at) : at) : null,
  };
}

/** One month's agent share going up (+) or down (−) because of a sale change. */
export type ShareMove = { month: string; delta: number };

/** IST month key (YYYY-MM) of a date. */
export function istMonthKey(d: Date): string {
  const ist = new Date(d.getTime() + 330 * 60000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** How a change moves agent share between months (approved sales count by decision date). */
export function shareMoves(
  before: { status: string; agentPayout: number; decidedAt: Date | null },
  after: { status: string; agentPayout: number; decidedAt: Date | null },
): ShareMove[] {
  const m = new Map<string, number>();
  const add = (d: Date | null, n: number) => {
    if (!d || !n) return;
    const k = istMonthKey(d);
    m.set(k, (m.get(k) ?? 0) + n);
  };
  if (before.status === "APPROVED") add(before.decidedAt, -before.agentPayout);
  if (after.status === "APPROVED") add(after.decidedAt, after.agentPayout);
  return [...m.entries()].filter(([, d]) => d !== 0).sort(([a], [b]) => a.localeCompare(b)).map(([month, delta]) => ({ month, delta }));
}

export type SaleChange = {
  next: SaleMoney;
  /** Approved → anything else. */
  reversing: boolean;
  /** Stays approved with a lower GroMo payout than already recorded. */
  lowering: boolean;
  /** Approved again after an earlier reversal (the earning comes back). */
  restoring: boolean;
  /** Agent share this change takes away from money already recorded (0 when none). */
  removedShare: number;
  moves: ShareMove[];
};

/**
 * Everything the manual Update dialog and the GroMo report import both need to
 * know about a change, computed the same way for both.
 */
export function planSaleChange(
  current: { status: string; earning: number; agentPayout: number; appliedAt: Date | null; decidedAt: Date | null },
  to: SaleStatus,
  opts: SaleStateOptions,
): SaleChange {
  const next = nextSaleState(current, to, opts);
  const wasApproved = current.status === "APPROVED";
  const reversing = wasApproved && to !== "APPROVED";
  const lowering = wasApproved && to === "APPROVED" && current.earning > 0 && next.earning < current.earning;
  const restoring = !wasApproved && to === "APPROVED" && ((opts.lastEarning ?? 0) > 0 || opts.lastApprovedAt != null);
  return {
    next,
    reversing,
    lowering,
    restoring,
    removedShare: wasApproved ? Math.max(0, current.agentPayout - next.agentPayout) : 0,
    moves: shareMoves(current, next),
  };
}

/**
 * One agent's money, net across months (the single ledger used by the payout
 * sheet, the earnings tile, the Pay dialog, the payment guard and every clawback
 * check), always as of now:
 * - `carried`: earned before the period minus paid for months before it (+ unpaid, − overpaid);
 * - `share` / `paid`: earned in the period and paid for it;
 * - `paidLater`: paid for LATER months. It is money the agent already has, so it lowers
 *   what is due for this month: a past month never asks to pay again what a later
 *   payment covered;
 * - `laterShare`: earned in later months (only used to tell "overpaid" from "paid ahead").
 */
export type LedgerEntry = { carried: number; share: number; paid: number; paidLater?: number; laterShare?: number };
export type LedgerBalance = Required<LedgerEntry> & {
  /** What may still be paid for work up to the end of the period: positive = owed to the agent, negative = paid ahead or overpaid. */
  balance: number;
  due: number;
  /** Paid more than earned in ALL months so far (to be recovered). Paying ahead for later work is not overpaid. */
  overpaid: number;
};

export function ledgerBalance(e: LedgerEntry): LedgerBalance {
  const paidLater = e.paidLater ?? 0;
  const laterShare = e.laterShare ?? 0;
  const through = e.carried + e.share - e.paid - paidLater;
  const allTime = through + laterShare;
  // capped by the all-time balance (never pay out more than the agent is owed overall)
  const balance = Math.min(through, allTime);
  return { carried: e.carried, share: e.share, paid: e.paid, paidLater, laterShare, balance, due: Math.max(0, balance), overpaid: Math.max(0, -allTime) };
}

/**
 * How much MORE the agent ends up overpaid (to be recovered) when `delta` (net
 * change to their earned share, usually negative) is applied to a net `balance`.
 * Money they were already overpaid before, or that is still unpaid, is not
 * counted: only what this change adds.
 */
export function addedOverpayment(balance: number, delta: number): number {
  if (delta >= 0) return 0;
  return Math.max(0, -(balance + delta)) - Math.max(0, -balance);
}

/** What a sale remembers about its recorded approval so that a re-approval restores it. */
export type ApprovalMemory = { previousEarning: number | null; previousDecidedAt: Date | null };

/**
 * The memory after a change: the GroMo payout it had whenever that payout is
 * lowered or removed (the newest one), and the EARLIEST date it was approved
 * before a reversal or lowering.
 */
export function rememberApproval(
  current: { status: string; earning: number; decidedAt: Date | null } & ApprovalMemory,
  change: Pick<SaleChange, "next" | "reversing" | "lowering">,
): ApprovalMemory {
  const previousEarning = current.earning > 0 && change.next.earning !== current.earning ? current.earning : current.previousEarning;
  const keepDate = current.status === "APPROVED" && current.decidedAt && (change.reversing || change.lowering);
  const previousDecidedAt =
    keepDate && current.decidedAt && (!current.previousDecidedAt || current.decidedAt < current.previousDecidedAt) ? current.decidedAt : current.previousDecidedAt;
  return { previousEarning, previousDecidedAt };
}

/**
 * Share moves that correct money already recorded (an approval reversed, lowered or
 * raised, or a sale approved again after a reversal). These go to SaleMoneyMove and
 * the payout sheet's "reversed" column. A first approval is not a correction.
 */
export function correctionMoves(current: { status: string }, change: Pick<SaleChange, "moves" | "restoring">): ShareMove[] {
  return current.status === "APPROVED" || change.restoring ? change.moves : [];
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

/**
 * Whether a NEW sale (a new application) may be started for this customer and card. Not while one is still
 * live (link sent, applied, or approved: the customer has the card); yes after every earlier application was
 * rejected, which is a re-application. Report rows with their own reference are handled by createSaleFromRow.
 */
export function mayStartApplication(sales: { status: string }[]): boolean {
  return sales.every((s) => s.status === "REJECTED");
}
