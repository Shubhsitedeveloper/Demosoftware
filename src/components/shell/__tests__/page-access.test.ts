import { describe, expect, it } from "vitest";
import { canOpenPage, pageRoles } from "../page-access";

describe("page access", () => {
  it("keeps admin pages to admins", () => {
    for (const path of ["/audit", "/sales/import", "/sales/import/"]) {
      expect(canOpenPage("ADMIN", path)).toBe(true);
      expect(canOpenPage("TEAM_LEADER", path)).toBe(false);
      expect(canOpenPage("AGENT", path)).toBe(false);
    }
  });
  it("lets admins and team leaders open the team page, not agents", () => {
    expect(canOpenPage("ADMIN", "/team")).toBe(true);
    expect(canOpenPage("TEAM_LEADER", "/team")).toBe(true);
    expect(canOpenPage("AGENT", "/team")).toBe(false);
  });
  it("leaves every other page open to all roles", () => {
    for (const path of ["/dashboard", "/sales", "/leads/abc", "/teams", "/auditor", "/calling"]) {
      expect(pageRoles(path)).toBeNull();
      expect(canOpenPage("AGENT", path)).toBe(true);
    }
  });
});
