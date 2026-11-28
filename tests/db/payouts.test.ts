/** markPaid against the database: the net ledger with balances carried between months, and double submits. */
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { markPaid } from "@/app/(app)/earnings/actions";
import { ledgerBalanceOf } from "@/lib/earnings";
import { asCurrent, makeLead, makeProduct, makeUser, requestKey, signInAs } from "./fixtures";

let admin: Awaited<ReturnType<typeof makeUser>>;
let agent: Awaited<ReturnType<typeof makeUser>>;

/** An approved sale decided mid-month (IST) with this agent share. */
async function approved(month: string, agentPayout: number) {
  const card = await makeProduct(agentPayout * 2);
  const lead = await makeLead(asCurrent(admin), agent.id);
  await db.sale.create({
    data: { leadId: lead.id, productId: card.id, userId: agent.id, status: "APPROVED", earning: agentPayout * 2, agentPayout, decidedAt: new Date(`${month}-15T06:00:00Z`) },
  });
}

const pay = (month: string, amount: number, extra: { allowOverpay?: boolean; requestKey?: string } = {}) =>
  markPaid({ userId: agent.id, month, amount, requestKey: extra.requestKey ?? requestKey(), allowOverpay: extra.allowOverpay });

beforeEach(async () => {
  admin = await makeUser("ADMIN");
  agent = await makeUser("AGENT", { payoutShare: 50 });
  await signInAs(admin.id);
});

describe("markPaid", () => {
  it("adds the unpaid balance of earlier months to what is due", async () => {
    await approved("2026-09", 1000);
    await approved("2026-10", 500);
    expect(await ledgerBalanceOf(agent.id, "2026-10")).toMatchObject({ carried: 1000, share: 500, balance: 1500 });

    const tooMuch = await pay("2026-10", 1600);
    expect(tooMuch.ok).toBe(false);
    if (!tooMuch.ok) expect(tooMuch.error).toMatch(/Only ₹1,500 is due/);

    expect((await pay("2026-10", 1500)).ok).toBe(true);
    expect(await ledgerBalanceOf(agent.id, "2026-10")).toMatchObject({ balance: 0 });
    expect(await db.auditLog.count({ where: { action: "payout.create", userId: admin.id } })).toBe(1);
  });

  it("deducts an earlier overpayment, and pays more only when the admin ticks it", async () => {
    await approved("2026-09", 1000);
    await approved("2026-10", 500);
    expect((await pay("2026-09", 1200)).ok).toBe(false);
    expect((await pay("2026-09", 1200, { allowOverpay: true })).ok).toBe(true);
    // 200 overpaid in September: only 300 of October's 500 is due.
    expect(await ledgerBalanceOf(agent.id, "2026-10")).toMatchObject({ carried: -200, balance: 300 });
    expect((await pay("2026-10", 301)).ok).toBe(false);
    expect((await pay("2026-10", 300)).ok).toBe(true);
  });

  it("voided payouts do not count", async () => {
    await approved("2026-10", 800);
    const r = await pay("2026-10", 800);
    if (!r.ok) throw new Error(r.error);
    await db.payout.update({ where: { id: r.data.id }, data: { voidedAt: new Date(), voidedById: admin.id, voidReason: "test" } });
    expect((await pay("2026-10", 800)).ok).toBe(true);
  });

  it("the same request sent five times at once records one payment", async () => {
    await approved("2026-10", 700);
    const key = requestKey();
    const results = await Promise.all(Array.from({ length: 5 }, () => pay("2026-10", 700, { requestKey: key })));
    expect(results.filter((r) => !r.ok)).toEqual([]);
    const ids = new Set(results.map((r) => (r.ok ? r.data.id : "")));
    expect(ids.size).toBe(1);
    expect(await db.payout.count({ where: { userId: agent.id } })).toBe(1);
  });

  it("two different payments at once cannot both take the same balance", async () => {
    await approved("2026-10", 1000);
    const results = await Promise.all([pay("2026-10", 1000), pay("2026-10", 1000)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await db.payout.aggregate({ where: { userId: agent.id, voidedAt: null }, _sum: { amount: true } }))._sum.amount).toBe(1000);
  });

  it("direct agency sales have no payout", async () => {
    const r = await markPaid({ userId: admin.id, month: "2026-10", amount: 100, requestKey: requestKey() });
    expect(r).toEqual({ ok: false, error: "Direct agency sales have no payout" });
  });
});
