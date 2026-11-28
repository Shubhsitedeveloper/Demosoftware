import { describe, expect, it } from "vitest";
import {
  appliedSharePercent, capEarning, clawbackAmount, computeAgentPayout, deriveLeadStatus, nextSaleState, payoutBalance, shareFor,
} from "../sales-core";

const now = new Date("2026-11-20T10:00:00Z");
const earlier = new Date("2026-11-10T10:00:00Z");
const base = { status: "LINK_SENT", earning: 0, appliedAt: null, decidedAt: null };
const opts = { commission: 2000, sharePercent: 70, now };

describe("computeAgentPayout", () => {
  it("is the share of the GroMo payout in whole rupees", () => {
    expect(computeAgentPayout(2000, 70)).toBe(1400);
    expect(computeAgentPayout(1250, 65)).toBe(813); // 812.5 rounds up
    expect(computeAgentPayout(999, 33)).toBe(330);
  });
  it("never goes outside 0-100% or below zero", () => {
    expect(computeAgentPayout(2000, 150)).toBe(2000);
    expect(computeAgentPayout(2000, -10)).toBe(0);
    expect(computeAgentPayout(-500, 70)).toBe(0);
    expect(computeAgentPayout(0, 70)).toBe(0);
  });
});

describe("shareFor / capEarning", () => {
  it("admin-owned sales are direct agency sales (0% agent share)", () => {
    expect(shareFor({ role: "ADMIN", payoutShare: 100 })).toBe(0);
    expect(shareFor({ role: "AGENT", payoutShare: 70 })).toBe(70);
    expect(shareFor({ role: "TEAM_LEADER", payoutShare: 80 })).toBe(80);
  });
  it("non-admins cannot record more than the card commission", () => {
    expect(capEarning(5000, 2000, false)).toBe(2000);
    expect(capEarning(1500, 2000, false)).toBe(1500);
    expect(capEarning(5000, 2000, true)).toBe(5000);
    expect(capEarning(-5, 2000, true)).toBe(0);
  });
});

describe("deriveLeadStatus", () => {
  it("has no opinion when the lead has no sales", () => {
    expect(deriveLeadStatus([])).toBeNull();
  });
  it("uses the best sale, not the last edited one", () => {
    expect(deriveLeadStatus(["REJECTED", "APPROVED"])).toBe("APPROVED");
    expect(deriveLeadStatus(["APPROVED", "REJECTED"])).toBe("APPROVED");
    expect(deriveLeadStatus(["REJECTED", "APPLIED", "LINK_SENT"])).toBe("APPLIED");
    expect(deriveLeadStatus(["REJECTED", "LINK_SENT"])).toBe("LINK_SENT");
  });
  it("is Rejected only when every sale was rejected", () => {
    expect(deriveLeadStatus(["REJECTED"])).toBe("REJECTED");
    expect(deriveLeadStatus(["REJECTED", "REJECTED"])).toBe("REJECTED");
  });
});

describe("nextSaleState", () => {
  it("Link sent → Applied sets the applied date and no money", () => {
    expect(nextSaleState(base, "APPLIED", opts)).toEqual({ status: "APPLIED", earning: 0, agentPayout: 0, appliedAt: now, decidedAt: null });
  });

  it("approval uses the card commission when no amount is given", () => {
    const s = nextSaleState({ ...base, status: "APPLIED", appliedAt: earlier }, "APPROVED", opts);
    expect(s).toEqual({ status: "APPROVED", earning: 2000, agentPayout: 1400, appliedAt: earlier, decidedAt: now });
  });

  it("approval straight from Link sent also fills the applied date", () => {
    const s = nextSaleState(base, "APPROVED", opts);
    expect(s.appliedAt).toEqual(now);
    expect(s.decidedAt).toEqual(now);
  });

  it("an explicit amount wins, including an explicit 0", () => {
    expect(nextSaleState(base, "APPROVED", { ...opts, earning: 2500 })).toMatchObject({ earning: 2500, agentPayout: 1750 });
    expect(nextSaleState(base, "APPROVED", { ...opts, earning: 0 })).toMatchObject({ earning: 0, agentPayout: 0 });
  });

  it("re-saving an approved sale without an amount keeps its amount and its decision date", () => {
    const cur = { status: "APPROVED", earning: 2600, appliedAt: earlier, decidedAt: earlier };
    expect(nextSaleState(cur, "APPROVED", opts)).toEqual({ status: "APPROVED", earning: 2600, agentPayout: 1820, appliedAt: earlier, decidedAt: earlier });
  });

  it("changing the amount of an approved sale keeps the decision date (stays in the same month)", () => {
    const cur = { status: "APPROVED", earning: 2600, appliedAt: earlier, decidedAt: earlier };
    expect(nextSaleState(cur, "APPROVED", { ...opts, earning: 1000 })).toMatchObject({ earning: 1000, agentPayout: 700, decidedAt: earlier });
  });

  it("reversing an approval removes the money and the decision date", () => {
    const cur = { status: "APPROVED", earning: 2600, appliedAt: earlier, decidedAt: earlier };
    expect(nextSaleState(cur, "APPLIED", opts)).toEqual({ status: "APPLIED", earning: 0, agentPayout: 0, appliedAt: earlier, decidedAt: null });
    expect(nextSaleState(cur, "REJECTED", opts)).toEqual({ status: "REJECTED", earning: 0, agentPayout: 0, appliedAt: earlier, decidedAt: now });
    expect(nextSaleState(cur, "LINK_SENT", opts)).toEqual({ status: "LINK_SENT", earning: 0, agentPayout: 0, appliedAt: null, decidedAt: null });
  });

  it("re-approving after a reversal restores the amount it had before", () => {
    const cur = { status: "APPLIED", earning: 0, appliedAt: earlier, decidedAt: null };
    expect(nextSaleState(cur, "APPROVED", { ...opts, lastEarning: 2600 })).toMatchObject({ earning: 2600, agentPayout: 1820, decidedAt: now });
    expect(nextSaleState(cur, "APPROVED", { ...opts, lastEarning: null })).toMatchObject({ earning: 2000 });
    expect(nextSaleState(cur, "APPROVED", { ...opts, lastEarning: 2600, earning: 900 })).toMatchObject({ earning: 900 });
  });

  it("a rejection that is saved again keeps its date", () => {
    const cur = { status: "REJECTED", earning: 0, appliedAt: earlier, decidedAt: earlier };
    expect(nextSaleState(cur, "REJECTED", opts).decidedAt).toEqual(earlier);
  });

  it("an amount is ignored unless the sale is approved", () => {
    expect(nextSaleState(base, "APPLIED", { ...opts, earning: 2500 })).toMatchObject({ earning: 0, agentPayout: 0 });
    expect(nextSaleState(base, "REJECTED", { ...opts, earning: 2500 })).toMatchObject({ earning: 0, agentPayout: 0 });
  });

  it("direct agency sale: the agent payout is 0", () => {
    expect(nextSaleState(base, "APPROVED", { ...opts, sharePercent: shareFor({ role: "ADMIN", payoutShare: 100 }) })).toMatchObject({ earning: 2000, agentPayout: 0 });
  });
});

describe("payout balance and clawback", () => {
  it("due and overpaid are never both positive or negative", () => {
    expect(payoutBalance(5000, 2000)).toEqual({ due: 3000, overpaid: 0 });
    expect(payoutBalance(5000, 5000)).toEqual({ due: 0, overpaid: 0 });
    expect(payoutBalance(3600, 5000)).toEqual({ due: 0, overpaid: 1400 });
  });
  it("clawback is what the agent holds beyond what remains earned", () => {
    expect(clawbackAmount(5000, 5000, 1400)).toBe(1400); // fully paid, then one sale reversed
    expect(clawbackAmount(5000, 4000, 1400)).toBe(400); // partly covered by what was still due
    expect(clawbackAmount(5000, 3600, 1400)).toBe(0); // exactly covered
    expect(clawbackAmount(5000, 0, 1400)).toBe(0); // nothing paid yet
  });
  it("shows the share that was really applied on a sale", () => {
    expect(appliedSharePercent(2000, 1400)).toBe(70);
    expect(appliedSharePercent(0, 0)).toBe(0);
  });
});
