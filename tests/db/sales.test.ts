/** Report import against the database: create a sale from a report row, and apply a report. */
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createSaleFromRow } from "@/app/(app)/sales/import/create-actions";
import { applyReport } from "@/app/(app)/sales/import/actions";
import { asCurrent, freshPhone, makeLead, makeProduct, makeUser, signInAs, uid } from "./fixtures";

let admin: Awaited<ReturnType<typeof makeUser>>;
let agent: Awaited<ReturnType<typeof makeUser>>;
let card: Awaited<ReturnType<typeof makeProduct>>;

beforeEach(async () => {
  admin = await makeUser("ADMIN");
  agent = await makeUser("AGENT", { payoutShare: 70 });
  card = await makeProduct(2000);
  await signInAs(admin.id);
});

const unwrap = <T,>(r: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(`action failed: ${r.error}`);
  return r.data;
};

describe("createSaleFromRow", () => {
  it("creates the customer and an approved sale with the report payout and the agent's share", async () => {
    const ref = `gr-${uid()}`;
    const phone = freshPhone();
    const row = { reference: ref, phone, status: "Approved", payout: "1500", product: card.name, date: "2026-10-05" };
    const r = unwrap(await createSaleFromRow(row, {}, { agentId: agent.id, productId: card.id }));
    expect(r).toMatchObject({ duplicate: false, leadCreated: true });

    const sale = await db.sale.findUniqueOrThrow({ where: { id: r.saleId }, include: { lead: true } });
    expect(sale).toMatchObject({ status: "APPROVED", earning: 1500, agentPayout: 1050, reference: ref.toUpperCase(), source: "REPORT", userId: agent.id });
    expect(sale.lead.assignedToId).toBe(agent.id);
    expect(sale.lead.phoneLast4).toBe(phone.slice(-4));
    expect(await db.auditLog.count({ where: { action: "sale.report_create", entityId: r.saleId } })).toBe(1);

    // The same row again (any spelling of the reference) finds the first sale.
    const again = unwrap(await createSaleFromRow({ ...row, reference: ` ${ref.toUpperCase()} ` }, {}, { agentId: agent.id, productId: card.id }));
    expect(again).toMatchObject({ saleId: r.saleId, duplicate: true });
  });

  it("two parallel calls for one row create one customer and one sale", async () => {
    const ref = `gr-${uid()}`;
    const row = { reference: ref, phone: freshPhone(), status: "Approved", payout: "1200", product: card.name };
    const results = await Promise.all(Array.from({ length: 2 }, () => createSaleFromRow(row, {}, { agentId: agent.id, productId: card.id })));
    const data = results.map(unwrap);
    expect(new Set(data.map((d) => d.saleId)).size).toBe(1);
    expect(data.filter((d) => !d.duplicate)).toHaveLength(1);
    expect(await db.sale.count({ where: { reference: ref.toUpperCase() } })).toBe(1);
    expect(await db.lead.count({ where: { sales: { some: { reference: ref.toUpperCase() } } } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: "sale.report_create", entityId: data[0].saleId } })).toBe(1);
  });

  it("five parallel calls without a reference still create one sale for the customer and card", async () => {
    const phone = freshPhone();
    const row = { phone, status: "Approved", payout: "900", product: card.name };
    const results = (await Promise.all(Array.from({ length: 5 }, () => createSaleFromRow(row, {}, { agentId: agent.id, productId: card.id })))).map(unwrap);
    expect(new Set(results.map((d) => d.saleId)).size).toBe(1);
    expect(await db.sale.count({ where: { productId: card.id } })).toBe(1);
  });

  it("refuses to attach the row to a customer with a different mobile number", async () => {
    const other = await makeLead(asCurrent(admin), agent.id);
    const r = await createSaleFromRow({ reference: `gr-${uid()}`, phone: freshPhone(), status: "Approved", product: card.name }, {}, { agentId: agent.id, productId: card.id, leadId: other.id });
    expect(r).toEqual({ ok: false, error: "This customer's mobile number does not match the report row." });
  });

  it("is admin only", async () => {
    await signInAs(agent.id);
    const r = await createSaleFromRow({ reference: `gr-${uid()}`, phone: freshPhone(), status: "Approved" }, {}, { agentId: agent.id, productId: card.id });
    expect(r).toEqual({ ok: false, error: "You don't have permission to do this" });
  });
});

describe("applyReport", () => {
  async function openSale(reference: string) {
    const lead = await makeLead(asCurrent(admin), agent.id);
    return db.sale.create({ data: { leadId: lead.id, productId: card.id, userId: agent.id, status: "LINK_SENT", reference } });
  }

  it("approves, reverses with corrections allowed, and restores the amount on re-approval", async () => {
    const ref = `APP-${uid()}`.toUpperCase();
    const sale = await openSale(ref);

    const first = unwrap(await applyReport([{ reference: ref.toLowerCase(), status: "Approved", payout: "1800", date: "2026-10-10" }]));
    expect(first).toMatchObject({ updated: 1, unmatched: 0 });
    let s = await db.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(s).toMatchObject({ status: "APPROVED", earning: 1800, agentPayout: 1260, source: "REPORT" });
    expect((await db.lead.findUniqueOrThrow({ where: { id: s.leadId } })).status).toBe("APPROVED");
    expect(await db.auditLog.count({ where: { action: "sale.report_import", userId: admin.id } })).toBe(1);

    // Re-applying the same file changes nothing.
    expect(unwrap(await applyReport([{ reference: ref, status: "Approved", payout: "1800", date: "2026-10-10" }]))).toMatchObject({ updated: 0, unchanged: 1 });

    // A decided sale is held unless corrections are allowed.
    expect(unwrap(await applyReport([{ reference: ref, status: "Rejected" }]))).toMatchObject({ updated: 0, held: 1 });
    expect((await db.sale.findUniqueOrThrow({ where: { id: sale.id } })).status).toBe("APPROVED");

    expect(unwrap(await applyReport([{ reference: ref, status: "Rejected" }], { allowCorrections: true }))).toMatchObject({ updated: 1, corrections: 1 });
    s = await db.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(s).toMatchObject({ status: "REJECTED", earning: 0, agentPayout: 0 });
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "sale.report", entityId: sale.id }, orderBy: { createdAt: "desc" } });
    expect(JSON.parse(log.meta!)).toMatchObject({ from: "APPROVED", to: "REJECTED", previousEarning: 1800 });

    // Approved again without a payout in the row: the earlier GroMo amount comes back.
    unwrap(await applyReport([{ reference: ref, status: "Approved" }], { allowCorrections: true }));
    s = await db.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(s).toMatchObject({ status: "APPROVED", earning: 1800, agentPayout: 1260 });
  });

  it("asks about unknown statuses before applying anything", async () => {
    const ref = `APP-${uid()}`.toUpperCase();
    const sale = await openSale(ref);
    const known = `APP-${uid()}`.toUpperCase();
    const other = await openSale(known);
    const r = await applyReport([
      { reference: known, status: "Approved", payout: "1000" },
      { reference: ref, status: "With the bank team" },
    ]);
    expect(r.ok).toBe(false);
    expect((await db.sale.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("LINK_SENT");
    expect((await db.sale.findUniqueOrThrow({ where: { id: sale.id } })).status).toBe("LINK_SENT");
  });

  it("two parallel applies of the same file change each sale once", async () => {
    const refs = [`APP-${uid()}`, `APP-${uid()}`].map((r) => r.toUpperCase());
    const sales = await Promise.all(refs.map(openSale));
    const rows = refs.map((reference) => ({ reference, status: "Approved", payout: "1000" }));
    const results = await Promise.all([applyReport(rows), applyReport(rows)]);
    // Either both succeed (the second finds nothing left to do) or the loser is told to preview again.
    for (const r of results) if (!r.ok) expect(r.error).toMatch(/Preview the report again|try again/i);
    expect(results.some((r) => r.ok && r.data.updated === 2)).toBe(true);
    for (const s of sales) expect(await db.sale.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ status: "APPROVED", earning: 1000, agentPayout: 700 });
    expect(await db.activity.count({ where: { leadId: { in: sales.map((s) => s.leadId) }, type: "STATUS" } })).toBe(2);
  });
});
