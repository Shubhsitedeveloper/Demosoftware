import { describe, expect, it } from "vitest";
import { isDecided, isDowngrade, parseAmount, parseGromoStatus } from "../gromo-report";
import { detectReportColumns, headerWords, statusKey } from "../report-columns";

describe("parseGromoStatus", () => {
  it.each([
    ["Approved", "APPROVED"],
    ["APPROVED", "APPROVED"],
    ["Card Issued", "APPROVED"],
    ["Card Approved", "APPROVED"],
    ["Success", "APPROVED"],
    ["Successful", "APPROVED"],
    ["Disbursed", "APPROVED"],
    ["Card Dispatched", "APPROVED"],
    ["Payout Done", "APPROVED"],
  ])("%s → %s", (raw, want) => expect(parseGromoStatus(raw)).toBe(want));

  it.each([
    ["Rejected", "REJECTED"],
    ["Rejected by bank", "REJECTED"],
    ["Unsuccessful", "REJECTED"],
    ["Disapproved", "REJECTED"],
    ["Not Approved", "REJECTED"],
    ["not_approved", "REJECTED"],
    ["Declined", "REJECTED"],
    ["Application Failed", "REJECTED"],
    ["Cancelled", "REJECTED"],
    ["Not Eligible", "REJECTED"],
    ["Ineligible", "REJECTED"],
  ])("negative wording %s is never an approval", (raw, want) => expect(parseGromoStatus(raw)).toBe(want));

  it.each([
    ["KYC Incomplete", "APPLIED"],
    ["Incomplete", "APPLIED"],
    ["Pending", "APPLIED"],
    ["Approval Pending", "APPLIED"],
    ["In Progress", "APPLIED"],
    ["in-progress", "APPLIED"],
    ["Under Review", "APPLIED"],
    ["KYC Verification", "APPLIED"],
    ["Application Submitted", "APPLIED"],
    ["Applied", "APPLIED"],
  ])("unfinished application %s is only Applied", (raw, want) => expect(parseGromoStatus(raw)).toBe(want));

  it("recognises link stages", () => {
    expect(parseGromoStatus("Link Sent")).toBe("LINK_SENT");
    expect(parseGromoStatus("Link shared")).toBe("LINK_SENT");
  });

  it("returns null for anything it does not know instead of guessing", () => {
    for (const raw of ["", "   ", null, undefined, "Stage 4", "Done??", "Processed by partner", "Yes", "Completely new wording", "Unsuccess"]) {
      const got = parseGromoStatus(raw as string);
      expect(got === null || got === "REJECTED" || got === "APPLIED", `${raw} → ${got}`).toBe(true);
      expect(got).not.toBe("APPROVED");
    }
    expect(parseGromoStatus("")).toBeNull();
    expect(parseGromoStatus(null)).toBeNull();
    expect(parseGromoStatus("Stage 4")).toBeNull();
    expect(parseGromoStatus("Yes")).toBeNull();
  });

  it("does not match words inside other words", () => {
    expect(parseGromoStatus("Unapprovedx")).toBeNull();
    expect(parseGromoStatus("Paidout")).toBeNull();
  });
});

describe("parseAmount", () => {
  it.each([
    ["Rs. 2,500", 2500],
    ["Rs. 1250", 1250],
    ["Rs.2500", 2500],
    ["₹1,250.50", 1251],
    ["₹2,000.00", 2000],
    ["2000", 2000],
    ["INR 1,00,000", 100000],
    [" 750 /-", 750],
    ["0", 0],
  ])("%s → %d", (raw, want) => expect(parseAmount(raw)).toBe(want));

  it("empty, text and out-of-range values are null, never 0", () => {
    for (const raw of ["", "   ", "NA", "-", "pending", null, undefined]) expect(parseAmount(raw as string)).toBeNull();
    expect(parseAmount("99,99,99,999")).toBeNull();
  });

  it("negative amounts (recoveries) are not payouts", () => {
    expect(parseAmount("-500")).toBeNull();
    expect(parseAmount("- Rs. 500")).toBeNull();
    expect(parseAmount("(500)")).toBeNull();
  });
});

describe("isDowngrade", () => {
  it("any move away from a decision is a reversal", () => {
    expect(isDowngrade("APPROVED", "APPLIED")).toBe(true);
    expect(isDowngrade("APPROVED", "LINK_SENT")).toBe(true);
    expect(isDowngrade("APPROVED", "REJECTED")).toBe(true);
    expect(isDowngrade("REJECTED", "APPROVED")).toBe(true);
    expect(isDowngrade("REJECTED", "APPLIED")).toBe(true);
  });
  it("forward moves and no-ops are fine", () => {
    expect(isDowngrade("LINK_SENT", "APPLIED")).toBe(false);
    expect(isDowngrade("LINK_SENT", "APPROVED")).toBe(false);
    expect(isDowngrade("APPLIED", "APPROVED")).toBe(false);
    expect(isDowngrade("APPLIED", "REJECTED")).toBe(false);
    expect(isDowngrade("APPROVED", "APPROVED")).toBe(false);
    expect(isDowngrade("APPLIED", "APPLIED")).toBe(false);
  });
  it("going back from Applied to Link sent is a downgrade", () => {
    expect(isDowngrade("APPLIED", "LINK_SENT")).toBe(true);
  });
  it("isDecided", () => {
    expect(isDecided("APPROVED")).toBe(true);
    expect(isDecided("REJECTED")).toBe(true);
    expect(isDecided("APPLIED")).toBe(false);
  });
});

describe("detectReportColumns", () => {
  it("splits headers into words", () => {
    expect(headerWords("ApplicationStatus")).toBe("application status");
    expect(headerWords("customer_mobile-no.")).toBe("customer mobile no");
  });

  it("maps a typical GroMo report", () => {
    const m = detectReportColumns(["Application ID", "Customer Mobile", "Product Name", "Application Status", "Payout Amount", "Updated Date"]);
    expect(m).toEqual({ reference: "Application ID", phone: "Customer Mobile", product: "Product Name", status: "Application Status", payout: "Payout Amount", date: "Updated Date" });
  });

  it('"Application Status" is the status, never the reference', () => {
    const m = detectReportColumns(["Application Status", "Mobile"]);
    expect(m.status).toBe("Application Status");
    expect(m.reference).toBe("");
  });

  it('"Contact Name" is not a phone and "Card Status" is not the product', () => {
    const m = detectReportColumns(["Contact Name", "Card Status", "Lead ID", "Card", "Phone Number"]);
    expect(m.phone).toBe("Phone Number");
    expect(m.status).toBe("Card Status");
    expect(m.product).toBe("Card");
    expect(m.reference).toBe("Lead ID");
  });

  it("leaves unknown columns unmapped", () => {
    expect(detectReportColumns(["Foo", "Bar"])).toEqual({ reference: "", phone: "", status: "", payout: "", product: "", date: "" });
  });

  it("statusKey normalises spacing and case", () => {
    expect(statusKey("  Stage   4 ")).toBe("stage 4");
  });
});
