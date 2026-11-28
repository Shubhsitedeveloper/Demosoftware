import { describe, expect, it } from "vitest";
import {
  istMonthKey, nextSaleState, planSaleChange, addedOverpayment, shareMoves, rememberApproval, correctionMoves,
} from "../sales-core";
import {
  addToTotals, bestProduct, bucketOf, emptyTotals, maskedPhoneHint, productScore, resolveStatus, totalsGap,
} from "../gromo-report";

const oct = new Date("2026-10-15T06:30:00Z");
const nov = new Date("2026-11-20T06:30:00Z");
const reportDay = new Date("2026-11-05T06:30:00Z");
const opts = { commission: 2000, sharePercent: 70, now: nov };
const rejected = { status: "REJECTED", earning: 0, agentPayout: 0, appliedAt: oct, decidedAt: nov };
const approved = { status: "APPROVED", earning: 2600, agentPayout: 1820, appliedAt: oct, decidedAt: oct };

describe("re-approval dates (earnings never jump months silently)", () => {
  it("goes back to the earliest approval date when the report gives none", () => {
    const s = nextSaleState(rejected, "APPROVED", { ...opts, lastEarning: 2600, lastApprovedAt: oct });
    expect(s).toMatchObject({ earning: 2600, agentPayout: 1820, decidedAt: oct });
  });
  it("uses the report's decision date when it has one", () => {
    expect(nextSaleState(rejected, "APPROVED", { ...opts, lastApprovedAt: oct, date: reportDay }).decidedAt).toEqual(reportDay);
  });
  it("a first approval is dated by the report, else today", () => {
    const applied = { status: "APPLIED", earning: 0, appliedAt: oct, decidedAt: null };
    expect(nextSaleState(applied, "APPROVED", { ...opts, date: reportDay }).decidedAt).toEqual(reportDay);
    expect(nextSaleState(applied, "APPROVED", opts).decidedAt).toEqual(nov);
  });
  it("a report date fills a missing applied date and dates a rejection", () => {
    const sent = { status: "LINK_SENT", earning: 0, appliedAt: null, decidedAt: null };
    expect(nextSaleState(sent, "REJECTED", { ...opts, date: reportDay })).toMatchObject({ appliedAt: reportDay, decidedAt: reportDay });
  });
  it("an approved sale keeps its own date even when the report has another", () => {
    expect(nextSaleState(approved, "APPROVED", { ...opts, date: reportDay }).decidedAt).toEqual(oct);
  });
});

describe("planSaleChange (shared by the Update dialog and the report import)", () => {
  it("a reversal removes the agent share from the month it was counted in", () => {
    const c = planSaleChange(approved, "REJECTED", opts);
    expect(c).toMatchObject({ reversing: true, lowering: false, restoring: false, removedShare: 1820 });
    expect(c.moves).toEqual([{ month: "2026-10", delta: -1820 }]);
  });
  it("a lower payout is a lowering, with the difference removed", () => {
    const c = planSaleChange(approved, "APPROVED", { ...opts, earning: 2000 });
    expect(c).toMatchObject({ lowering: true, reversing: false, removedShare: 420 });
    expect(c.moves).toEqual([{ month: "2026-10", delta: -420 }]);
  });
  it("a higher payout removes nothing", () => {
    const c = planSaleChange(approved, "APPROVED", { ...opts, earning: 3000 });
    expect(c).toMatchObject({ lowering: false, removedShare: 0 });
    expect(c.moves).toEqual([{ month: "2026-10", delta: 280 }]);
  });
  it("re-approval restores the last payout into the first approval month", () => {
    const c = planSaleChange(rejected, "APPROVED", { ...opts, lastEarning: 2600, lastApprovedAt: oct });
    expect(c).toMatchObject({ restoring: true, removedShare: 0 });
    expect(c.next.earning).toBe(2600);
    expect(c.moves).toEqual([{ month: "2026-10", delta: 1820 }]);
  });
  it("a first approval is not a restoration", () => {
    expect(planSaleChange({ ...rejected, status: "APPLIED", decidedAt: null }, "APPROVED", opts).restoring).toBe(false);
  });
});

describe("shareMoves / addedOverpayment", () => {
  it("IST month boundaries", () => {
    expect(istMonthKey(new Date("2026-10-31T18:29:00Z"))).toBe("2026-10");
    expect(istMonthKey(new Date("2026-10-31T18:31:00Z"))).toBe("2026-11");
  });
  it("money moving between months shows on both", () => {
    expect(shareMoves({ status: "APPROVED", agentPayout: 1000, decidedAt: oct }, { status: "APPROVED", agentPayout: 1000, decidedAt: nov })).toEqual([
      { month: "2026-10", delta: -1000 },
      { month: "2026-11", delta: 1000 },
    ]);
  });
  it("nothing moves for open sales", () => {
    expect(shareMoves({ status: "APPLIED", agentPayout: 0, decidedAt: null }, { status: "REJECTED", agentPayout: 0, decidedAt: nov })).toEqual([]);
  });
  it("recovers only what was already paid (net balance = earned − paid)", () => {
    expect(addedOverpayment(0, -1820)).toBe(1820);
    expect(addedOverpayment(1000, -1820)).toBe(820);
    expect(addedOverpayment(3000, -1820)).toBe(0);
    expect(addedOverpayment(0, 500)).toBe(0);
  });
});

describe("what a sale remembers about its approval", () => {
  const none = { previousEarning: null, previousDecidedAt: null };
  it("keeps the payout and the approval date when an approval is reversed", () => {
    const change = planSaleChange(approved, "REJECTED", opts);
    expect(rememberApproval({ ...approved, ...none }, change)).toEqual({ previousEarning: 2600, previousDecidedAt: oct });
  });
  it("keeps the newest payout but the EARLIEST approval date", () => {
    const later = { ...approved, earning: 3000, agentPayout: 2100, decidedAt: nov, previousEarning: 2600, previousDecidedAt: oct };
    expect(rememberApproval(later, planSaleChange(later, "REJECTED", opts))).toEqual({ previousEarning: 3000, previousDecidedAt: oct });
  });
  it("changes nothing on a first approval, and a re-approval restores both", () => {
    const open = { status: "APPLIED", earning: 0, agentPayout: 0, appliedAt: oct, decidedAt: null, ...none };
    expect(rememberApproval(open, planSaleChange(open, "APPROVED", opts))).toEqual(none);
    const reversed = { ...open, status: "REJECTED", decidedAt: nov, previousEarning: 2600, previousDecidedAt: oct };
    const again = planSaleChange(reversed, "APPROVED", { ...opts, lastEarning: 2600, lastApprovedAt: oct, now: new Date("2026-12-05T06:30:00Z") });
    expect(again.next).toMatchObject({ earning: 2600, decidedAt: oct });
    expect(again.restoring).toBe(true);
  });
  it("a re-approval with a typed payout still goes back to the first approval month", () => {
    const reversed = { status: "REJECTED", earning: 0, agentPayout: 0, appliedAt: oct, decidedAt: nov };
    const r = planSaleChange(reversed, "APPROVED", { ...opts, earning: 1500, lastApprovedAt: oct, now: new Date("2026-12-05T06:30:00Z") });
    expect(r.next).toMatchObject({ earning: 1500, decidedAt: oct });
  });
});

describe("corrections recorded for the payout sheet", () => {
  it("records reversals, lowerings and re-approvals, never a first approval", () => {
    expect(correctionMoves(approved, planSaleChange(approved, "REJECTED", opts))).toEqual([{ month: "2026-10", delta: -1820 }]);
    const open = { status: "APPLIED", earning: 0, agentPayout: 0, appliedAt: oct, decidedAt: null };
    expect(correctionMoves(open, planSaleChange(open, "APPROVED", opts))).toEqual([]);
    const reversed = { ...open, status: "REJECTED", decidedAt: nov };
    expect(correctionMoves(reversed, planSaleChange(reversed, "APPROVED", { ...opts, lastEarning: 2600, lastApprovedAt: oct }))).toEqual([{ month: "2026-10", delta: 1820 }]);
  });
});

describe("report helpers", () => {
  const cards = [
    { id: "1", bank: "HDFC", name: "Millennia" },
    { id: "2", bank: "HDFC", name: "Regalia Gold" },
    { id: "3", bank: "SBI", name: "SimplyCLICK" },
  ];
  it("picks a card only when the name clearly points to one", () => {
    expect(bestProduct("HDFC Millennia Credit Card", cards)?.id).toBe("1");
    expect(bestProduct("HDFC Bank card", cards)).toBeNull(); // tie
    expect(bestProduct("Axis Ace", cards)).toBeNull();
    expect(productScore("", cards[0])).toBe(0);
  });
  it("resolves statuses with the admin's choices", () => {
    expect(resolveStatus("Approved", {})).toBe("APPROVED");
    expect(resolveStatus("  ", {})).toBe("empty");
    expect(resolveStatus("Completed", {})).toBe("unknown");
    expect(resolveStatus("Completed", { completed: "APPROVED" })).toBe("APPROVED");
    expect(resolveStatus("Weird  Thing", { "weird thing": "SKIP" })).toBe("skip");
  });
  it("reads the last 4 digits of a masked mobile", () => {
    expect(maskedPhoneHint("XXXXXX1234")).toBe("1234");
    expect(maskedPhoneHint("98XXXXX234")).toBeNull(); // only 3 digits at the end
    expect(maskedPhoneHint("98xxxx5678")).toBe("5678");
    expect(maskedPhoneHint("+91 ******4321")).toBe("4321");
    expect(maskedPhoneHint("Ref 1234")).toBeNull();
    expect(maskedPhoneHint("")).toBeNull();
  });
  it("totals count rows by bucket and payout only for approvals", () => {
    const t = emptyTotals();
    addToTotals(t, "APPROVED", 2000);
    addToTotals(t, "APPROVED", null);
    addToTotals(t, "APPLIED", 900);
    addToTotals(t, "LINK_SENT", 0);
    addToTotals(t, "REJECTED", 500);
    expect(t).toEqual({ approved: { count: 2, payout: 2000 }, pending: { count: 2, payout: 0 }, rejected: { count: 1, payout: 0 } });
    expect(bucketOf("APPLIED")).toBe("pending");
    const crm = addToTotals(emptyTotals(), "APPROVED", 1500);
    expect(totalsGap(t, crm).approved).toEqual({ count: 1, payout: 500 });
    expect(totalsGap(t, crm).pending).toEqual({ count: 2, payout: 0 });
  });
});
