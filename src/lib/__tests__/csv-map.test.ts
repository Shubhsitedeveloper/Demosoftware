import { describe, expect, it } from "vitest";
import { mapLeadHeaders, normalizeHeader } from "../csv-map";

describe("lead CSV header mapping", () => {
  it("maps the sample file", () => {
    const m = mapLeadHeaders(["Name", "Mobile", "City", "Monthly Income", "CIBIL", "Employment", "Age", "Source"]);
    expect(m).toEqual({ name: "Name", phone: "Mobile", city: "City", income: "Monthly Income", cibil: "CIBIL", employment: "Employment", age: "Age", source: "Source" });
  });

  it("treats Contact Name as the name, not the mobile number", () => {
    const m = mapLeadHeaders(["Contact Name", "Contact Number", "Agent"]);
    expect(m.name).toBe("Contact Name");
    expect(m.phone).toBe("Contact Number");
  });

  it("never maps Agent or Agent Name to Age or Name", () => {
    const m = mapLeadHeaders(["Agent", "Agent Name", "Phone No."]);
    expect(m.age).toBe("");
    expect(m.name).toBe("");
    expect(m.phone).toBe("Phone No.");
  });

  it("does not use a generic Score column as CIBIL, or Message as Age", () => {
    const m = mapLeadHeaders(["Customer", "WhatsApp Number", "Score", "Message", "Lead Source"]);
    expect(m.cibil).toBe("");
    expect(m.age).toBe("");
    expect(m.name).toBe("Customer");
    expect(m.phone).toBe("WhatsApp Number");
    expect(m.source).toBe("Lead Source");
  });

  it("prefers the exact header when two could match", () => {
    const m = mapLeadHeaders(["Customer City", "Customer Name", "Mobile"]);
    expect(m.name).toBe("Customer Name");
    expect(m.city).toBe("Customer City");
  });

  it("normalises camelCase and punctuation", () => {
    expect(normalizeHeader("  Mobile_No. ")).toBe("mobile no");
    expect(normalizeHeader("fullName")).toBe("full name");
  });
});
