import { describe, expect, it } from "vitest";
import { baselinePlan, missingTriggers, rerunsOnBaseline, withSchema } from "../../../scripts/db-sync-core.mjs";
import { AUDIT_KEEP_FOREVER, auditCutoff, auditRetentionMonths, keptForever } from "../audit-retention-core";
import { mayStartApplication } from "../sales-core";

describe("db-sync baseline of a db-push database", () => {
  const names = ["0_init", "a_two_step", "b_reference_key", "c_repair"];
  it("marks only the migrations up to the one the live schema matches, so the rest run with their triggers", () => {
    expect(baselinePlan(names, 0, new Set(["c_repair"]))).toEqual({ resolve: ["0_init"], rerun: [] });
    expect(baselinePlan(names, 2, new Set(["c_repair"]))).toEqual({ resolve: ["0_init", "a_two_step", "b_reference_key"], rerun: [] });
  });
  it("runs again the marked migrations it resolves (db push never creates their triggers)", () => {
    expect(baselinePlan(names, 3, new Set(["c_repair"]))).toEqual({ resolve: names, rerun: ["c_repair"] });
  });
  it("refuses a database that matches no migration", () => {
    expect(baselinePlan(names, -1, new Set())).toBeNull();
    expect(baselinePlan(names, 4, new Set())).toBeNull();
  });
  it("reads the rerun marker only as a comment line", () => {
    expect(rerunsOnBaseline("-- db-sync: rerun-on-baseline\nALTER TABLE x;")).toBe(true);
    expect(rerunsOnBaseline("ALTER TABLE x; -- not db-sync: rerun-on-baseline")).toBe(false);
    expect(rerunsOnBaseline("")).toBe(false);
  });
  it("reports a missing reference-key trigger", () => {
    expect(missingTriggers([{ table: "Sale", trigger: "Sale_referenceKey" }])).toEqual([]);
    expect(missingTriggers([{ table: "Lead", trigger: "Sale_referenceKey" }])).toEqual([{ table: "Sale", trigger: "Sale_referenceKey" }]);
  });
  it("points a URL at a scratch schema", () => {
    expect(withSchema("postgresql://u:p@h:5432/db?schema=public&sslmode=require", "_dbsync_1")).toBe("postgresql://u:p@h:5432/db?schema=_dbsync_1&sslmode=require");
  });
});

describe("audit log retention", () => {
  it("defaults to 24 months, never below 6, and 0 keeps everything", () => {
    expect(auditRetentionMonths(undefined)).toBe(24);
    expect(auditRetentionMonths("")).toBe(24);
    expect(auditRetentionMonths("abc")).toBe(24);
    expect(auditRetentionMonths("-3")).toBe(24);
    expect(auditRetentionMonths("1")).toBe(6);
    expect(auditRetentionMonths("36")).toBe(36);
    expect(auditRetentionMonths("9999")).toBe(120);
    expect(auditRetentionMonths("0")).toBeNull();
  });
  it("cuts off whole calendar months back", () => {
    expect(auditCutoff(24, new Date("2026-11-28T10:00:00Z")).toISOString()).toBe("2024-11-28T10:00:00.000Z");
  });
  it("keeps security and compliance records forever", () => {
    for (const a of ["login.success", "user.role_change", "payout.create", "settings.update", "lead.erase", "lead.purge", "lead.export", "export.payouts", "sale.reference_duplicate", "logout"]) {
      expect(keptForever(a, null)).toBe(true);
    }
    expect(keptForever("lead.call_logged", null)).toBe(false);
    expect(keptForever("sale.status", '{"from":"APPLIED"}')).toBe(false);
    expect(keptForever("anything.else", '{"alert":true}')).toBe(true);
    expect(AUDIT_KEEP_FOREVER.length).toBeGreaterThan(5);
  });
});

describe("re-applications", () => {
  it("a new application only when every earlier one for the card was rejected", () => {
    expect(mayStartApplication([])).toBe(true);
    expect(mayStartApplication([{ status: "REJECTED" }, { status: "REJECTED" }])).toBe(true);
    expect(mayStartApplication([{ status: "REJECTED" }, { status: "LINK_SENT" }])).toBe(false);
    expect(mayStartApplication([{ status: "APPLIED" }])).toBe(false);
    expect(mayStartApplication([{ status: "APPROVED" }])).toBe(false);
  });
});
