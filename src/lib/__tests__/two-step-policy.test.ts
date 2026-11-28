import { describe, expect, it } from "vitest";
import { newTwoStepDeadline, REAUTH_WINDOW_MS, recentlyConfirmed, TWO_STEP_GRACE_DAYS, twoStepDeadline, twoStepOverdue } from "@/lib/session-core";

const DAY = 86_400_000;
const now = Date.UTC(2026, 10, 28, 12);
const base = { role: "ADMIN", totpEnabledAt: null, twoStepDueAt: null, createdAt: new Date(now - 30 * DAY) };

describe("two-step sign-in for admins", () => {
  it("is not required for other roles or once it is on", () => {
    expect(twoStepDeadline({ ...base, role: "AGENT" })).toBeNull();
    expect(twoStepDeadline({ ...base, role: "TEAM_LEADER" })).toBeNull();
    expect(twoStepDeadline({ ...base, totpEnabledAt: new Date(now) })).toBeNull();
  });

  it("uses the stored due date, else a grace period after the account was created", () => {
    const due = new Date(now + 3 * DAY);
    expect(twoStepDeadline({ ...base, twoStepDueAt: due })).toEqual(due);
    expect(twoStepDeadline(base)?.getTime()).toBe(base.createdAt.getTime() + TWO_STEP_GRACE_DAYS * DAY);
    expect(newTwoStepDeadline(now).getTime()).toBe(now + TWO_STEP_GRACE_DAYS * DAY);
  });

  it("is overdue only after the date, and can be switched off with TWO_STEP_REQUIRED=false", () => {
    expect(twoStepOverdue(null, now)).toBe(false);
    expect(twoStepOverdue(new Date(now + 1000), now)).toBe(false);
    expect(twoStepOverdue(new Date(now), now)).toBe(true);
    expect(twoStepOverdue(new Date(now - DAY), now, { TWO_STEP_REQUIRED: "true" })).toBe(true);
    expect(twoStepOverdue(new Date(now - DAY), now, { TWO_STEP_REQUIRED: "false" })).toBe(false);
  });
});

describe("recent password confirmation", () => {
  it("lasts 10 minutes", () => {
    expect(recentlyConfirmed(null, now)).toBe(false);
    expect(recentlyConfirmed(undefined, now)).toBe(false);
    expect(recentlyConfirmed(new Date(now - 60_000), now)).toBe(true);
    expect(recentlyConfirmed(new Date(now - REAUTH_WINDOW_MS + 1000), now)).toBe(true);
    expect(recentlyConfirmed(new Date(now - REAUTH_WINDOW_MS), now)).toBe(false);
  });

  it("does not trust a time far in the future", () => {
    expect(recentlyConfirmed(new Date(now + 3600_000), now)).toBe(false);
  });
});
