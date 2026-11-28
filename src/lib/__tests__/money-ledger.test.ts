import { describe, expect, it } from "vitest";
import { addedOverpayment, ledgerBalance } from "../sales-core";
import { normRef, parseAmount, parseGromoStatus, parseReportDate, pickSaleFor, typedPhoneMatchesRow } from "../gromo-report";

describe("one net ledger (carry included)", () => {
  it("adds what is still unpaid from earlier months", () => {
    expect(ledgerBalance({ carried: 500, share: 2000, paid: 1000 })).toMatchObject({ balance: 1500, due: 1500, overpaid: 0 });
  });
  it("deducts an earlier overpayment", () => {
    expect(ledgerBalance({ carried: -700, share: 1000, paid: 0 })).toMatchObject({ balance: 300, due: 300, overpaid: 0 });
    expect(ledgerBalance({ carried: -700, share: 0, paid: 0 })).toMatchObject({ balance: -700, due: 0, overpaid: 700 });
  });
});

describe("a past month counts payments recorded in later months", () => {
  // Megha: earned 1,120 in Oct and 1,820 in Nov; 2,520 was paid for Nov. Net she is owed 420.
  const oct = { carried: 0, share: 1120, paid: 0, paidLater: 2520, laterShare: 1820 };
  const nov = { carried: 1120, share: 1820, paid: 2520 };
  it("October shows nothing due (the November payment covered it) and is not overpaid", () => {
    expect(ledgerBalance(oct)).toMatchObject({ balance: -1400, due: 0, overpaid: 0 });
  });
  it("November shows the 420 still owed", () => {
    expect(ledgerBalance(nov)).toMatchObject({ balance: 420, due: 420, overpaid: 0 });
  });
  it("a past month shows an overpayment only when the agent is overpaid across all months", () => {
    expect(ledgerBalance({ ...oct, paidLater: 3200 })).toMatchObject({ due: 0, overpaid: 260 });
  });
  it("what is due for a past month is never more than the all-time balance", () => {
    expect(ledgerBalance({ carried: 0, share: 1000, paid: 0, paidLater: 0, laterShare: 500 })).toMatchObject({ balance: 1000, due: 1000 });
  });
});

describe("addedOverpayment: only what this change adds", () => {
  it("does not count money already overpaid before the change", () => {
    // Megha: already ₹700 overpaid, a ₹910 reversal adds ₹910 (not ₹1,610).
    expect(addedOverpayment(-700, -910)).toBe(910);
  });
  it("uses unpaid money from earlier months first", () => {
    expect(addedOverpayment(500, -910)).toBe(410);
    expect(addedOverpayment(1000, -910)).toBe(0);
  });
  it("is zero for a gain or no change", () => {
    expect(addedOverpayment(-700, 0)).toBe(0);
    expect(addedOverpayment(-700, 300)).toBe(0);
  });
});

describe("pickSaleFor: a mobile number never takes a sale with another reference", () => {
  const idfc = { id: "a", reference: "GRM3550624", product: { bank: "IDFC FIRST", name: "Millennia" } };
  const axis = { id: "b", reference: null, product: { bank: "Axis", name: "Neo" } };
  const hdfc = { id: "c", reference: null, product: { bank: "HDFC", name: "Millennia" } };

  it("a row with its own reference skips sales that already have a different one", () => {
    expect(pickSaleFor({ reference: "RV4OTHER9", product: "Axis Neo" }, [idfc])).toBeNull();
    expect(pickSaleFor({ reference: "RV4OTHER9", product: "" }, [idfc])).toBeNull();
  });
  it("a row that names a card only takes a sale for that card", () => {
    expect(pickSaleFor({ reference: "", product: "SBI SimplyCLICK" }, [axis])).toBeNull();
    expect(pickSaleFor({ reference: "", product: "Axis Neo Credit Card" }, [axis])).toEqual({ sale: axis });
  });
  it("one sale and no card name: that sale", () => {
    expect(pickSaleFor({ reference: "", product: "" }, [axis])).toEqual({ sale: axis });
  });
  it("picks the one card the name points to, else ambiguous", () => {
    expect(pickSaleFor({ reference: "", product: "HDFC Millennia" }, [axis, hdfc, idfc])).toEqual({ sale: hdfc });
    expect(pickSaleFor({ reference: "", product: "Millennia" }, [hdfc, idfc])).toEqual({ ambiguous: 2 });
    expect(pickSaleFor({ reference: "", product: "" }, [axis, hdfc])).toEqual({ ambiguous: 2 });
  });
  it("a masked mobile needs a card name", () => {
    expect(pickSaleFor({ reference: "", product: "" }, [axis], { requireCard: true })).toBeNull();
    expect(pickSaleFor({ reference: "", product: "Axis Neo" }, [axis], { requireCard: true })).toEqual({ sale: axis });
  });
});

describe("typedPhoneMatchesRow", () => {
  it("must be the row's number, or end in the row's last 4 digits", () => {
    expect(typedPhoneMatchesRow("9876543210", { phone: "9876543210", hint: "3210" })).toBe(true);
    expect(typedPhoneMatchesRow("9876500000", { phone: "9876543210", hint: "3210" })).toBe(false);
    expect(typedPhoneMatchesRow("9123454521", { phone: null, hint: "4521" })).toBe(true);
    expect(typedPhoneMatchesRow("9123450000", { phone: null, hint: "4521" })).toBe(false);
    expect(typedPhoneMatchesRow("9123450000", { phone: null, hint: null })).toBe(true);
  });
});

describe("references are written in one spelling", () => {
  it("upper case, trimmed, no spaces", () => {
    expect(normRef("  grm 2611 120451 ")).toBe("GRM2611120451");
  });
});

describe("the sample report reads cleanly", () => {
  const now = new Date("2026-11-28T06:30:00Z");
  it("statuses, amounts and dates from the sample all parse", () => {
    expect(["Card Dispatched", "KYC Pending", "Rejected - Low CIBIL", "Approved", "Application Submitted"].map(parseGromoStatus)).toEqual([
      "APPROVED", "APPLIED", "REJECTED", "APPROVED", "APPLIED",
    ]);
    expect(parseAmount("₹2,100.00")).toBe(2100);
    expect(parseAmount("Rs. 1,500")).toBe(1500);
    expect(parseReportDate("12-Nov-2026", now)?.toISOString()).toBe("2026-11-12T06:30:00.000Z");
  });
});
