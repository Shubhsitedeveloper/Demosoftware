import { describe, expect, it } from "vitest";
import { agentEarningsHref, agentLeadsHref, teamTodayLabel } from "../drill";

describe("dashboard drill-down links", () => {
  it("opens the agent's leads with overdue follow-ups first", () => {
    expect(agentLeadsHref("cm123")).toBe("/leads?agent=cm123&sort=followup");
  });
  it("opens the agent's earnings sheet", () => {
    expect(agentEarningsHref("cm123")).toBe("/earnings?agent=cm123");
  });
  it("encodes unexpected characters instead of breaking the query", () => {
    expect(agentLeadsHref("a&b=c")).toBe("/leads?agent=a%26b%3Dc&sort=followup");
  });
});

describe("teamTodayLabel", () => {
  const row = { name: "Aarti", calls: 34, target: 60, connected: 12, links: 3, overdue: 1 };
  it("reads calls against the target", () => {
    expect(teamTodayLabel(row)).toBe("Aarti: 34 of 60 calls, 12 connected, 3 links, 1 overdue follow-up. Open their leads");
  });
  it("handles no target and singular counts", () => {
    expect(teamTodayLabel({ ...row, calls: 1, target: null, links: 1, overdue: 0 })).toBe("Aarti: 1 call, 12 connected, 1 link, 0 overdue follow-ups. Open their leads");
  });
});
