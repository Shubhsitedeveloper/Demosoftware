import { describe, expect, it } from "vitest";
import { normRef, parseAmount, parseGromoStatus, parseReportDate } from "../gromo-report";

describe("negated and conditional statuses are never guessed", () => {
  for (const s of ["Not Successful", "Not Completed", "Card Not Issued", "Not Activated", "Not Paid", "Non Approved", "No Success", "Pre-approved", "Preapproved", "Yet to be approved", "Approval awaited"]) {
    it(`${s} is not Approved`, () => expect(parseGromoStatus(s)).not.toBe("APPROVED"));
  }
  it("keeps clear rejections", () => {
    for (const s of ["Not Approved", "Not Eligible", "Unsuccessful", "Disapproved", "Rejected by bank", "Declined"]) expect(parseGromoStatus(s)).toBe("REJECTED");
  });
  it("keeps clear approvals", () => {
    for (const s of ["Approved", "Card Issued", "Payout Done", "Disbursed"]) expect(parseGromoStatus(s)).toBe("APPROVED");
  });
  it("does not treat a finished form as an approval", () => {
    for (const s of ["Application Completed", "Successful", "Success", "Completed"]) expect(parseGromoStatus(s)).toBeNull();
  });
  it("keeps in-progress", () => {
    for (const s of ["KYC Incomplete", "Pending", "Under Review", "Application Submitted"]) expect(parseGromoStatus(s)).toBe("APPLIED");
  });
});

describe("parseAmount takes a whole cell or nothing", () => {
  it("reads normal amounts", () => {
    expect(parseAmount("Rs. 2,500")).toBe(2500);
    expect(parseAmount("₹1,250.50")).toBe(1251);
    expect(parseAmount("2500/-")).toBe(2500);
    expect(parseAmount("1,00,000")).toBe(100000);
    expect(parseAmount("INR 900")).toBe(900);
    expect(parseAmount("0")).toBe(0);
  });
  it("refuses anything ambiguous", () => {
    for (const s of ["INR 2 500", "2.500", "12/11/2026", "-500", "(500)", "Rs. -500", "2500 approx", "", "abc"]) expect(parseAmount(s)).toBeNull();
  });
});

describe("parseReportDate", () => {
  const now = new Date("2026-12-05T10:00:00Z");
  const day = (d: Date | null) => d && new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
  it("reads Indian, ISO and month-name dates as IST days", () => {
    expect(day(parseReportDate("30/11/2026", now))).toBe("2026-11-30");
    expect(day(parseReportDate("2026-11-30 22:00:00", now))).toBe("2026-11-30");
    expect(day(parseReportDate("2026-11-30T22:00:00Z", now))).toBe("2026-11-30");
    expect(day(parseReportDate("5-Nov-26", now))).toBe("2026-11-05");
    expect(day(parseReportDate("11/30/2026", now))).toBe("2026-11-30");
  });
  it("returns null for the unreadable or the future", () => {
    for (const s of ["", "yesterday", "31/02/2026", "01/01/2030", "45000"]) expect(parseReportDate(s, now)).toBeNull();
  });
});

describe("normRef", () => {
  it("normalises spelling", () => {
    expect(normRef(" b2 ref 008 ")).toBe("B2REF008");
    expect(normRef(null)).toBe("");
  });
});

import { detectReportColumns } from "../report-columns";
describe("date column", () => {
  it("prefers the approval date over the created date", () => {
    const m = detectReportColumns(["Lead ID", "Created Date", "Status", "Approved Date", "Payout Date", "Payout"]);
    expect(m.date).toBe("Approved Date");
    expect(m.payout).toBe("Payout");
  });
  it("falls back to any date", () => expect(detectReportColumns(["Ref", "Status", "Created Date"]).date).toBe("Created Date"));
});
