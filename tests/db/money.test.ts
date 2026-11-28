/**
 * Money and references against the database (round 5): a past month after a later payment, the reversed
 * column from SaleMoneyMove, manual re-approval months, the guarded manual update, "creatable" rows, the
 * unique reference key, and a full-size (5,000-row) report import.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { markPaid } from "@/app/(app)/earnings/actions";
import { updateSaleStatus } from "@/app/(app)/sales/actions";
import { applyReport, previewReport } from "@/app/(app)/sales/import/actions";
import { createSaleFromRow } from "@/app/(app)/sales/import/create-actions";
import { markAppliedAction } from "@/components/lead/actions";
import { ledgerBalanceOf, payoutSheet } from "@/lib/earnings";
import { syncLeadStatuses } from "@/lib/sales";
import { deriveLeadStatus } from "@/lib/sales-core";
import { asCurrent, freshPhone, makeLead, makeProduct, makeUser, requestKey, signInAs, uid } from "./fixtures";

let admin: Awaited<ReturnType<typeof makeUser>>;
let agent: Awaited<ReturnType<typeof makeUser>>;
let card: Awaited<ReturnType<typeof makeProduct>>;

beforeEach(async () => {
  admin = await makeUser("ADMIN");
  agent = await makeUser("AGENT", { payoutShare: 70 });
  card = await makeProduct(2000);
  await signInAs(admin.id);
});
afterEach(() => vi.restoreAllMocks());

const unwrap = <T,>(r: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(`action failed: ${r.error}`);
  return r.data;
};
const mid = (month: string) => new Date(`${month}-15T06:00:00Z`);

async function approvedSale(month: string, agentPayout: number, extra: { reference?: string } = {}) {
  const lead = await makeLead(asCurrent(admin), agent.id);
  const product = await makeProduct(agentPayout * 2);
  return db.sale.create({
    data: { leadId: lead.id, productId: product.id, userId: agent.id, status: "APPROVED", earning: Math.round(agentPayout / 0.7), agentPayout, decidedAt: mid(month), sentAt: mid(month), ...extra },
  });
}

describe("a past month after a payment recorded in a later month", () => {
  it("pay November, then open October: nothing is due twice", async () => {
    // Megha: earned 1,120 in October and 1,820 in November; 2,520 paid for November. Net still owed: 420.
    await approvedSale("2026-10", 1120);
    await approvedSale("2026-11", 1820);
    unwrap(await markPaid({ userId: agent.id, month: "2026-11", amount: 2520, requestKey: requestKey() }));

    expect(await ledgerBalanceOf(agent.id, "2026-10")).toMatchObject({ share: 1120, paidLater: 2520, due: 0, overpaid: 0 });
    expect(await ledgerBalanceOf(agent.id, "2026-11")).toMatchObject({ due: 420, overpaid: 0 });
    const oct = (await payoutSheet("2026-10", [agent.id]))[0];
    expect(oct).toMatchObject({ share: 1120, due: 0, overpaid: 0, paidLater: 2520 });

    // The guard agrees with the sheet: paying October's 1,120 again needs the "Pay more than due" tick.
    const again = await markPaid({ userId: agent.id, month: "2026-10", amount: 1120, requestKey: requestKey() });
    expect(again).toMatchObject({ ok: false });
    if (!again.ok) expect(again.error).toMatch(/Nothing is due/);
    unwrap(await markPaid({ userId: agent.id, month: "2026-11", amount: 420, requestKey: requestKey() }));
    expect(await ledgerBalanceOf(agent.id, null)).toMatchObject({ balance: 0 });
  });

  it("a past month shows an overpayment only when the agent is overpaid overall", async () => {
    await approvedSale("2026-10", 1000);
    unwrap(await markPaid({ userId: agent.id, month: "2026-11", amount: 1300, requestKey: requestKey(), allowOverpay: true }));
    expect(await ledgerBalanceOf(agent.id, "2026-10")).toMatchObject({ due: 0, overpaid: 300 });
  });
});

describe("manual Update", () => {
  async function appliedSale(reference?: string) {
    const lead = await makeLead(asCurrent(admin), agent.id);
    return db.sale.create({ data: { leadId: lead.id, productId: card.id, userId: agent.id, status: "APPLIED", appliedAt: mid("2026-10"), sentAt: mid("2026-10"), reference } });
  }

  it("a re-approval with a typed payout goes back to the first approval month, and the reversal is on the sheet", async () => {
    const sale = await appliedSale();
    await db.sale.update({ where: { id: sale.id }, data: { status: "APPROVED", earning: 2000, agentPayout: 1400, decidedAt: mid("2026-10") } });

    expect(unwrap(await updateSaleStatus({ saleId: sale.id, status: "REJECTED" }))).toMatchObject({ done: true });
    let s = await db.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(s).toMatchObject({ status: "REJECTED", previousEarning: 2000, previousDecidedAt: mid("2026-10") });
    expect((await payoutSheet("2026-10", [agent.id]))[0]).toMatchObject({ share: 0, reversed: 1400 });

    const r = unwrap(await updateSaleStatus({ saleId: sale.id, status: "APPROVED", earning: 1500 }));
    expect(r).toMatchObject({ done: true, earning: 1500 });
    s = await db.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(s).toMatchObject({ status: "APPROVED", earning: 1500, agentPayout: 1050, decidedAt: mid("2026-10") });
    // −1,400 then +1,050 back into October: 350 net taken back.
    expect((await payoutSheet("2026-10", [agent.id]))[0]).toMatchObject({ share: 1050, reversed: 350 });
    expect(await db.saleMoneyMove.count({ where: { saleId: sale.id } })).toBe(2);
  });

  it("refuses to overwrite a sale that changed after it was read (an import running at the same time)", async () => {
    const sale = await appliedSale();
    const delegate = db.sale;
    const read = delegate.findFirst.bind(delegate);
    vi.spyOn(delegate, "findFirst").mockImplementationOnce((async (args: Parameters<typeof read>[0]) => {
      const r = await read(args);
      // the import approves it between the read and the write
      await db.sale.update({ where: { id: sale.id }, data: { status: "APPROVED", earning: 1800, agentPayout: 1260, decidedAt: mid("2026-11") } });
      return r;
    }) as unknown as typeof delegate.findFirst);
    const res = await updateSaleStatus({ saleId: sale.id, status: "REJECTED" });
    expect(res).toEqual({ ok: false, error: "This sale was changed meanwhile (for example by a GroMo report import). Reload the page and try again." });
    expect(await db.sale.findUniqueOrThrow({ where: { id: sale.id } })).toMatchObject({ status: "APPROVED", earning: 1800 });
  });

  it("two sales saving the same reference at once: one wins, the other gets the reference message", async () => {
    const [a, b] = await Promise.all([appliedSale(), appliedSale()]);
    const ref = `GRM${uid()}`.toUpperCase();
    const results = await Promise.all([a, b].map((s) => updateSaleStatus({ saleId: s.id, status: "APPLIED", reference: ref })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    for (const r of results) if (!r.ok) expect(r.error).toMatch(/reference already belongs to another sale/);
    expect(await db.sale.count({ where: { referenceKey: ref } })).toBe(1);
  });
});

describe("reference key", () => {
  it("is kept by the database in one spelling, and a second sale cannot take it", async () => {
    const lead = await makeLead(asCurrent(admin), agent.id);
    const ref = uid();
    const s = await db.sale.create({ data: { leadId: lead.id, productId: card.id, userId: agent.id, reference: ` grm ${ref} ` } });
    expect((await db.sale.findUniqueOrThrow({ where: { id: s.id } })).referenceKey).toBe(`GRM${ref.toUpperCase()}`);
    const other = await makeLead(asCurrent(admin), agent.id);
    await expect(db.sale.create({ data: { leadId: other.id, productId: card.id, userId: agent.id, reference: `GRM${ref.toUpperCase()}` } })).rejects.toMatchObject({ code: "P2002" });
    await db.sale.update({ where: { id: s.id }, data: { reference: null } });
    expect((await db.sale.findUniqueOrThrow({ where: { id: s.id } })).referenceKey).toBeNull();
  });

  it("markApplied twice in parallel with one reference on two sales: exactly one keeps it", async () => {
    const sales = await Promise.all(
      [0, 1].map(async () => {
        const lead = await makeLead(asCurrent(admin), agent.id);
        return db.sale.create({ data: { leadId: lead.id, productId: card.id, userId: agent.id } });
      }),
    );
    const ref = `GRM${uid()}`.toUpperCase();
    const results = await Promise.all(sales.map((s) => markAppliedAction({ saleId: s.id, reference: ref.toLowerCase() })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    for (const r of results) if (!r.ok) expect(r.error).toBe("This GroMo reference is already saved on another application. Check the number and try again.");
    expect(await db.sale.count({ where: { referenceKey: ref } })).toBe(1);
  });
});

describe("Create sale from a report row", () => {
  it("is not offered when the customer already has this card under another reference (re-application after a rejection)", async () => {
    const phone = freshPhone();
    const lead = await makeLead(asCurrent(admin), agent.id, phone);
    const oldRef = `OLD${uid()}`.toUpperCase();
    await db.sale.create({ data: { leadId: lead.id, productId: card.id, userId: agent.id, status: "REJECTED", decidedAt: mid("2026-09"), reference: oldRef } });

    const row = { reference: `NEW${uid()}`, phone, status: "Approved", payout: "1000", product: `${card.bank} ${card.name}` };
    const p = unwrap(await previewReport([row]));
    expect(p.unmatched).toHaveLength(1);
    expect(p.unmatched[0].creatable).toBe(false);
    expect(p.unmatched[0].reason).toContain(`under reference ${oldRef}`);
    // and what the preview says is what create does
    const r = await createSaleFromRow(row, {}, { agentId: agent.id, productId: card.id, leadId: lead.id });
    expect(r.ok).toBe(false);

    // A different card for the same customer is creatable, and the create succeeds.
    const other = await makeProduct(1500);
    const row2 = { ...row, reference: `NEW${uid()}`, product: `${other.bank} ${other.name}` };
    const p2 = unwrap(await previewReport([row2]));
    expect(p2.unmatched[0].creatable).toBe(true);
    expect(unwrap(await createSaleFromRow(row2, {}, { agentId: agent.id, productId: other.id, leadId: lead.id }))).toMatchObject({ duplicate: false });
  });
});

describe("applyReport", () => {
  it("writes the money memory and moves in the same transaction, and restores on re-approval", async () => {
    const ref = `APP${uid()}`.toUpperCase();
    const lead = await makeLead(asCurrent(admin), agent.id);
    const sale = await db.sale.create({ data: { leadId: lead.id, productId: card.id, userId: agent.id, status: "APPLIED", reference: ref, sentAt: mid("2026-10"), appliedAt: mid("2026-10") } });
    unwrap(await applyReport([{ reference: ref, status: "Approved", payout: "1800", date: "2026-10-20" }]));
    unwrap(await applyReport([{ reference: ref, status: "Rejected", date: "2026-11-02" }], { allowCorrections: true }));
    const s = await db.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(s).toMatchObject({ status: "REJECTED", previousEarning: 1800 });
    expect(s.previousDecidedAt?.toISOString().slice(0, 10)).toBe("2026-10-20");
    expect((await payoutSheet("2026-10", [agent.id]))[0]).toMatchObject({ reversed: 1260 });
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe("REJECTED");

    unwrap(await applyReport([{ reference: ref, status: "Approved" }], { allowCorrections: true }));
    const back = await db.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(back).toMatchObject({ status: "APPROVED", earning: 1800, agentPayout: 1260 });
    expect(back.decidedAt?.toISOString().slice(0, 10)).toBe("2026-10-20");
    expect((await payoutSheet("2026-10", [agent.id]))[0]).toMatchObject({ share: 1260, reversed: 0 });
  });

  it("set-based lead status sync matches deriveLeadStatus", async () => {
    const cases: string[][] = [["APPROVED", "REJECTED"], ["APPLIED", "LINK_SENT"], ["LINK_SENT"], ["REJECTED", "REJECTED"]];
    const leads = [];
    for (const statuses of cases) {
      const lead = await makeLead(asCurrent(admin), agent.id);
      await db.lead.update({ where: { id: lead.id }, data: { nextFollowUpAt: new Date() } });
      for (const status of statuses) await db.sale.create({ data: { leadId: lead.id, productId: (await makeProduct()).id, userId: agent.id, status } });
      leads.push(lead.id);
    }
    await syncLeadStatuses(leads);
    for (const [i, id] of leads.entries()) {
      const l = await db.lead.findUniqueOrThrow({ where: { id } });
      expect(l.status).toBe(deriveLeadStatus(cases[i]));
      expect(l.nextFollowUpAt === null).toBe(["APPROVED", "REJECTED"].includes(l.status));
    }
  });

  it("applies a full 5,000-row report in one go", async () => {
    const n = 5000;
    const tag = uid();
    await db.lead.createMany({
      data: Array.from({ length: n }, (_, i) => ({ name: `Load ${tag} ${i}`, phoneEnc: "x", phoneHash: `load-${tag}-${i}`, phoneLast4: "----", assignedToId: agent.id })),
    });
    const leads = await db.lead.findMany({ where: { phoneHash: { startsWith: `load-${tag}-` } }, select: { id: true, phoneHash: true } });
    const refOf = (h: string) => `L${tag}${h.split("-").pop()}`.toUpperCase();
    await db.sale.createMany({ data: leads.map((l) => ({ leadId: l.id, productId: card.id, userId: agent.id, status: "APPLIED", reference: refOf(l.phoneHash), sentAt: mid("2026-10"), appliedAt: mid("2026-10") })) });
    const rows = leads.map((l) => ({ reference: refOf(l.phoneHash), status: "Approved", payout: "1000", date: "2026-10-25" }));

    const t0 = Date.now();
    const r = unwrap(await applyReport(rows));
    const ms = Date.now() - t0;
    expect(r).toMatchObject({ updated: n, unmatched: 0 });
    expect(ms).toBeLessThan(60_000);
    console.log(`[test:db] applyReport ${n} rows: ${ms} ms`);
    expect(await db.sale.count({ where: { leadId: { in: leads.map((l) => l.id) }, status: "APPROVED", earning: 1000, agentPayout: 700, source: "REPORT" } })).toBe(n);
    expect(await db.lead.count({ where: { id: { in: leads.map((l) => l.id) }, status: "APPROVED" } })).toBe(n);
    expect((await payoutSheet("2026-10", [agent.id]))[0]).toMatchObject({ share: 700 * n, approvals: n });
    // The schema is shared by every test file: 5,000 customers would show up in other files' searches.
    await db.lead.deleteMany({ where: { id: { in: leads.map((l) => l.id) } } });
  }, 120_000);
});
