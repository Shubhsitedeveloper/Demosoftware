import { describe, expect, it } from "vitest";
import { clampScore, clearsDueFollowUp, followUpProblem, manualStatusProblem, queueBucket, scoreLabelFor } from "../lead-rules";
import { ruleNote } from "../notes-core";

const now = new Date("2026-11-28T06:30:00Z"); // 12:00 IST
const h = (n: number) => new Date(now.getTime() + n * 3600000);
const lead = (o: Partial<Parameters<typeof queueBucket>[0]> = {}) => ({ status: "CALLED", dnc: false, nextFollowUpAt: null, lastContactAt: null, scoreLabel: null, ...o });

describe("queueBucket", () => {
  it("serves due follow-ups first, whatever the status", () => {
    expect(queueBucket(lead({ nextFollowUpAt: h(-1) }), now)).toBe("FOLLOW_UP");
    expect(queueBucket(lead({ status: "NEW", nextFollowUpAt: h(-1), lastContactAt: h(-0.5) }), now)).toBe("FOLLOW_UP");
  });
  it("never serves a lead scheduled for later, including new leads", () => {
    expect(queueBucket(lead({ status: "NEW", nextFollowUpAt: h(20) }), now)).toBeNull();
    expect(queueBucket(lead({ scoreLabel: "HOT", nextFollowUpAt: h(2) }), now)).toBeNull();
  });
  it("skips DNC, closed and just-contacted leads", () => {
    expect(queueBucket(lead({ dnc: true }), now)).toBeNull();
    for (const status of ["APPROVED", "REJECTED", "NOT_INTERESTED"]) expect(queueBucket(lead({ status }), now)).toBeNull();
    expect(queueBucket(lead({ lastContactAt: h(-1) }), now)).toBeNull();
    expect(queueBucket(lead({ lastContactAt: h(-3) }), now)).toBe("OTHER");
  });
  it("orders new, hot and other leads", () => {
    expect(queueBucket(lead({ status: "NEW" }), now)).toBe("NEW");
    expect(queueBucket(lead({ scoreLabel: "WARM" }), now)).toBe("HOT");
    expect(queueBucket(lead({ scoreLabel: "COLD" }), now)).toBe("OTHER");
  });
});

describe("follow-up rules", () => {
  it("rejects past times but allows a slow tap", () => {
    expect(followUpProblem(h(-1), now)).toMatch(/past/);
    expect(followUpProblem(new Date(now.getTime() - 30_000), now)).toBeNull();
    expect(followUpProblem(h(24), now)).toBeNull();
    expect(followUpProblem(h(24 * 400), now)).toMatch(/year/);
    expect(followUpProblem(new Date("nope"), now)).toMatch(/valid/);
  });
  it("only a connected call clears a due follow-up", () => {
    expect(clearsDueFollowUp("CONNECTED", h(-1), now)).toBe(true);
    expect(clearsDueFollowUp("NO_ANSWER", h(-1), now)).toBe(false);
    expect(clearsDueFollowUp("BUSY", h(-1), now)).toBe(false);
    expect(clearsDueFollowUp("CONNECTED", h(5), now)).toBe(false);
    expect(clearsDueFollowUp("CONNECTED", null, now)).toBe(false);
  });
});

describe("manualStatusProblem", () => {
  it("allows only pre-application statuses by hand", () => {
    expect(manualStatusProblem("NEW", "INTERESTED")).toBeNull();
    expect(manualStatusProblem("CALLED", "NOT_INTERESTED")).toBeNull();
    for (const to of ["LINK_SENT", "APPLIED", "APPROVED", "REJECTED"]) expect(manualStatusProblem("INTERESTED", to)).toBeTruthy();
  });
  it("protects leads whose status comes from an application", () => {
    expect(manualStatusProblem("APPROVED", "NEW")).toBeTruthy();
    expect(manualStatusProblem("APPLIED", "NOT_INTERESTED")).toBeTruthy();
    expect(manualStatusProblem("LINK_SENT", "NOT_INTERESTED")).toBeNull();
    expect(manualStatusProblem("LINK_SENT", "LINK_SENT")).toBeNull();
  });
});

describe("clampScore", () => {
  it("keeps the AI within 15 points of the baseline", () => {
    expect(clampScore(100, 50)).toBe(65);
    expect(clampScore(0, 50)).toBe(35);
    expect(clampScore(55, 50)).toBe(55);
    expect(clampScore(120, 95)).toBe(100);
    expect(clampScore(Number.NaN, 40)).toBe(40);
  });
  it("labels from the final score", () => {
    expect(scoreLabelFor(70)).toBe("HOT");
    expect(scoreLabelFor(45)).toBe("WARM");
    expect(scoreLabelFor(44)).toBe("COLD");
  });
});

describe("ruleNote", () => {
  it("does not read 'manager' or 'book' as interest signals", () => {
    expect(ruleNote("He is a bank manager, will think", now).interest).toBe("MEDIUM");
    expect(ruleNote("Wants to book a cab first, call later", now).interest).toBe("MEDIUM");
  });
  it("never suggests Not Interested", () => {
    const r = ruleNote("Customer said not interested, nahi chahiye", now);
    expect(r.interest).toBe("NONE");
    expect(r.suggestedStatus).toBeNull();
    expect(r.followUpAt).toBeNull();
  });
  it("reads interest and money only when they are really there", () => {
    const r = ruleNote("Salary 40k, interested, cibil 760", now);
    expect(r.interest).toBe("HIGH");
    expect(r.suggestedStatus).toBe("INTERESTED");
    expect(r.extracted.monthlyIncome).toBe(40000);
    expect(r.extracted.cibil).toBe(760);
    expect(ruleNote("income 45,000 per month", now).extracted.monthlyIncome).toBe(45000);
  });
  it("treats '11 kal' as a time, not an income", () => {
    const r = ruleNote("11 kal call karna", now);
    expect(r.extracted.monthlyIncome).toBeNull();
    expect(r.followUpAt).not.toBeNull();
  });
  it("understands 'kal 4 baje' as tomorrow 4 PM IST", () => {
    expect(ruleNote("kal 4 baje call karna", now).followUpAt).toBe("2026-11-29T10:30:00.000Z");
    expect(ruleNote("call back at 6 pm", now).followUpAt).toBe("2026-11-28T12:30:00.000Z");
    expect(ruleNote("shaam ko baat karenge", now).followUpAt).toBe("2026-11-28T12:30:00.000Z");
    expect(ruleNote("no time given", now).followUpAt).toBeNull();
  });
});

import { autoRetryAt } from "../lead-rules";
describe("autoRetryAt", () => {
  const ist = (d: Date | null) => d && new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 16);
  it("ignores answered calls", () => expect(autoRetryAt("CONNECTED", 1, new Date())).toBeNull());
  it("retries in 3 hours during the day", () => expect(ist(autoRetryAt("NO_ANSWER", 1, new Date("2026-11-28T06:30:00Z")))).toBe("2026-11-28T15:00"));
  it("moves a late retry to next morning", () => expect(ist(autoRetryAt("BUSY", 2, new Date("2026-11-28T13:00:00Z")))).toBe("2026-11-29T10:30"));
  it("goes to next day after three tries", () => expect(ist(autoRetryAt("NO_ANSWER", 3, new Date("2026-11-28T05:00:00Z")))).toBe("2026-11-29T10:30"));
  it("parks for a week after six tries", () => expect(ist(autoRetryAt("SWITCHED_OFF", 6, new Date("2026-11-28T05:00:00Z")))).toBe("2026-12-05T11:00"));
});
