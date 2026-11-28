/**
 * Round 6, money and data: Apply does exactly what the preview showed (fingerprint) and reports what is to be
 * recovered; one ledger rule (serializable + agent lock) for the import, markPaid and the manual Update, raced
 * here; re-applications for the same card keyed by reference (report, Create sale, link and "mark applied");
 * the reference-key trigger and its repair migration; AuditLog retention.
 */
import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { markPaid } from "@/app/(app)/earnings/actions";
import { updateSaleStatus } from "@/app/(app)/sales/actions";
import { applyReport, previewReport } from "@/app/(app)/sales/import/actions";
import { createSaleFromRow, saleFromRowChoices } from "@/app/(app)/sales/import/create-actions";
import { markAppliedAction, sendLinkAction } from "@/components/lead/actions";
import { ledgerBalanceOf, ledgerTransaction } from "@/lib/earnings";
import { pruneAuditLog } from "@/lib/audit-retention";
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
const CHANGED = /changed since the preview/;

/** An approved sale worth `share` to the agent, nothing paid yet. */
async function approvedSale(share = 1400) {
  const lead = await makeLead(asCurrent(admin), agent.id);
  const ref = `PAY${uid()}`.toUpperCase();
  const sale = await db.sale.create({
    data: { leadId: lead.id, productId: card.id, userId: agent.id, status: "APPROVED", earning: 2000, agentPayout: share, decidedAt: mid("2026-10"), sentAt: mid("2026-10"), reference: ref },
  });
  return { sale, ref };
}

describe("Apply does exactly what was previewed", () => {
  it("refuses when a payment was recorded after the preview, then applies the new preview and reports the recovery", async () => {
    const { sale, ref } = await approvedSale();
    const rows = [{ reference: ref, status: "Rejected" }];
    const opts = { allowCorrections: true };
    const before = unwrap(await previewReport(rows, opts));
    expect(before.clawbacks[0]).toMatchObject({ removed: 1400, recover: 0 });

    // Another tab pays the agent for that sale.
    unwrap(await markPaid({ userId: agent.id, month: "2026-10", amount: 1400, requestKey: requestKey() }));
    const stale = await applyReport(rows, opts, before.fingerprint);
    expect(stale).toMatchObject({ ok: false, error: expect.stringMatching(CHANGED) });
    expect((await db.sale.findUniqueOrThrow({ where: { id: sale.id } })).status).toBe("APPROVED");

    const again = unwrap(await previewReport(rows, opts));
    expect(again.fingerprint).not.toBe(before.fingerprint);
    expect(again.clawbacks[0]).toMatchObject({ recover: 1400 });
    expect(unwrap(await applyReport(rows, opts, again.fingerprint))).toMatchObject({ updated: 1, recover: 1400, recoverAgents: 1 });
    expect((await ledgerBalanceOf(agent.id, null)).overpaid).toBe(1400);
  });

  it("refuses an apply without a preview, and one whose rows changed", async () => {
    const { ref } = await approvedSale();
    const p = unwrap(await previewReport([{ reference: ref, status: "Approved", payout: "2000" }]));
    expect((await applyReport([{ reference: ref, status: "Approved", payout: "2000" }], {}, "")).ok).toBe(false);
    expect(await applyReport([{ reference: ref, status: "Approved", payout: "2500" }], {}, p.fingerprint)).toMatchObject({ ok: false, error: expect.stringMatching(CHANGED) });
  });
});

describe("one ledger rule for import, markPaid and the manual Update", () => {
  it("a payment waits for a running reversal that holds the agent, then sees it", async () => {
    const { sale } = await approvedSale();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    // Stands in for an import reversing the sale: same rule, so it locks the agent first.
    const reversal = ledgerTransaction([agent.id], async (tx) => {
      await tx.sale.update({ where: { id: sale.id }, data: { status: "REJECTED", earning: 0, agentPayout: 0, decidedAt: mid("2026-11") } });
      locked();
      await held;
    });
    await isLocked;
    const pay = markPaid({ userId: agent.id, month: "2026-10", amount: 1400, requestKey: requestKey() });
    await new Promise((r) => setTimeout(r, 300));
    release();
    await reversal;
    const res = await pay;
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/Nothing is due/) });
    expect(await db.payout.count({ where: { userId: agent.id, voidedAt: null } })).toBe(0);
  });

  it("markPaid racing a report reversal: never both, the agent is never silently overpaid", async () => {
    for (let i = 0; i < 4; i++) {
      const { ref } = await approvedSale();
      const rows = [{ reference: ref, status: "Rejected" }];
      const opts = { allowCorrections: true };
      const p = unwrap(await previewReport(rows, opts));
      expect(p.clawbacks[0].recover).toBe(0);
      const due = (await ledgerBalanceOf(agent.id, "2026-10")).balance;
      const [applied, paid] = await Promise.all([
        applyReport(rows, opts, p.fingerprint),
        markPaid({ userId: agent.id, month: "2026-10", amount: due, requestKey: requestKey() }),
      ]);
      expect([applied.ok, paid.ok].filter(Boolean)).toHaveLength(1);
      if (!applied.ok) expect(applied.error).toMatch(/changed since the preview|changed while the report was being applied/);
      expect((await ledgerBalanceOf(agent.id, null)).overpaid).toBe(0);
    }
  });

  it("the manual Update racing markPaid is judged on the same ledger", async () => {
    const { sale } = await approvedSale();
    const [upd, paid] = await Promise.all([
      updateSaleStatus({ saleId: sale.id, status: "REJECTED" }),
      markPaid({ userId: agent.id, month: "2026-10", amount: 1400, requestKey: requestKey() }),
    ]);
    expect(upd.ok).toBe(true);
    // Whichever came second saw the first: the payment was refused, or the update asked to confirm the clawback.
    const s = await db.sale.findUniqueOrThrow({ where: { id: sale.id } });
    const payouts = await db.payout.count({ where: { userId: agent.id, voidedAt: null } });
    if (s.status === "REJECTED") {
      expect(paid).toMatchObject({ ok: false, error: expect.stringMatching(/Nothing is due/) });
      expect(payouts).toBe(0);
    } else {
      expect(paid.ok).toBe(true);
      expect((upd as { ok: true; data: { done: boolean } }).data.done).toBe(false);
    }
    expect((await ledgerBalanceOf(agent.id, null)).overpaid).toBe(0);
  });
});

describe("re-applications for the same card, keyed by reference", () => {
  it("report: a new reference for a card rejected earlier is a new application that can be created and is matched again", async () => {
    const phone = freshPhone();
    const lead = await makeLead(asCurrent(admin), agent.id, phone);
    const oldRef = `OLD${uid()}`.toUpperCase();
    const old = await db.sale.create({ data: { leadId: lead.id, productId: card.id, userId: agent.id, status: "REJECTED", decidedAt: mid("2026-09"), reference: oldRef } });

    const row = { reference: `NEW${uid()}`, phone, status: "Approved", payout: "1000", product: `${card.bank} ${card.name}` };
    const p = unwrap(await previewReport([row]));
    expect(p.unmatched[0]).toMatchObject({ creatable: true, reason: expect.stringContaining(`reference ${oldRef}`) });
    expect(p.unmatched[0].reason).toContain("new application");
    expect(unwrap(await saleFromRowChoices(row)).leads[0].cards).not.toContain(card.id);
    const created = unwrap(await createSaleFromRow(row, {}, { agentId: agent.id, productId: card.id, leadId: lead.id }));
    expect(created.duplicate).toBe(false);
    expect(await db.sale.count({ where: { leadId: lead.id, productId: card.id } })).toBe(2);
    // The same row again finds it; both references match their own sale.
    expect(unwrap(await createSaleFromRow(row, {}, { agentId: agent.id, productId: card.id, leadId: lead.id }))).toMatchObject({ saleId: created.saleId, duplicate: true });
    const both = unwrap(await previewReport([row, { reference: oldRef, phone, status: "Rejected" }]));
    expect(both).toMatchObject({ unchanged: 2, unmatched: [] });
    expect((await db.sale.findUniqueOrThrow({ where: { id: old.id } })).status).toBe("REJECTED");
  });

  it("a live sale without a reference is the application: no second sale is created for its card", async () => {
    const phone = freshPhone();
    const lead = await makeLead(asCurrent(admin), agent.id, phone);
    await db.sale.create({ data: { leadId: lead.id, productId: card.id, userId: agent.id, status: "APPLIED", appliedAt: mid("2026-10") } });
    const row = { reference: `NEW${uid()}`, status: "Approved", payout: "1000", product: `${card.bank} ${card.name}` };
    expect(unwrap(await saleFromRowChoices({ ...row, phone })).leads[0].cards).toContain(card.id);
    const r = await createSaleFromRow({ ...row, phone: `XXXXXX${phone.slice(-4)}` }, {}, { agentId: agent.id, productId: card.id, leadId: lead.id });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("without a reference") });
    // and the database refuses a second unreferenced live sale for the card
    await expect(db.sale.create({ data: { leadId: lead.id, productId: card.id, userId: agent.id } })).rejects.toMatchObject({ code: "P2002" });
  });

  it("lead: sending the link again after a rejection starts a new application, marked applied with its own reference", async () => {
    await db.product.update({ where: { id: card.id }, data: { defaultLink: "https://gromo.example/apply" } });
    const lead = await makeLead(asCurrent(admin), agent.id);
    await db.lead.update({ where: { id: lead.id }, data: { consent: true, consentAt: new Date() } });
    const send = () => sendLinkAction({ leadId: lead.id, productId: card.id, message: "Apply here: https://gromo.example/apply", channel: "COPY" });

    expect(unwrap(await send())).toMatchObject({ resent: false });
    expect(unwrap(await send())).toMatchObject({ resent: true });
    const first = await db.sale.findFirstOrThrow({ where: { leadId: lead.id, productId: card.id } });
    const ref1 = `R1${uid()}`.toUpperCase();
    unwrap(await markAppliedAction({ saleId: first.id, reference: ref1 }));
    expect(unwrap(await send())).toMatchObject({ resent: true }); // still in progress: a reminder
    await db.sale.update({ where: { id: first.id }, data: { status: "REJECTED", decidedAt: new Date() } });

    // Two clicks at once after the rejection: one new application.
    const [a, b] = await Promise.all([send(), send()]);
    expect([unwrap(a).resent, unwrap(b).resent].sort()).toEqual([false, true]);
    const sales = await db.sale.findMany({ where: { leadId: lead.id, productId: card.id }, orderBy: { sentAt: "asc" } });
    expect(sales.map((s) => s.status)).toEqual(["REJECTED", "LINK_SENT"]);
    // The old reference belongs to the old application; the new one gets its own.
    expect(await markAppliedAction({ saleId: sales[1].id, reference: ref1 })).toMatchObject({ ok: false });
    const ref2 = `R2${uid()}`.toUpperCase();
    unwrap(await markAppliedAction({ saleId: sales[1].id, reference: ref2 }));
    expect(await db.sale.findUniqueOrThrow({ where: { id: sales[1].id } })).toMatchObject({ status: "APPLIED", referenceKey: ref2, applicationKey: ref2 });
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe("APPLIED");
  });

  it("reopening a rejected sale without a reference while another live one exists is refused with a clear message", async () => {
    const lead = await makeLead(asCurrent(admin), agent.id);
    const old = await db.sale.create({ data: { leadId: lead.id, productId: card.id, userId: agent.id, status: "REJECTED", decidedAt: mid("2026-09") } });
    await db.sale.create({ data: { leadId: lead.id, productId: card.id, userId: agent.id, status: "LINK_SENT" } });
    expect(await updateSaleStatus({ saleId: old.id, status: "APPLIED" })).toMatchObject({ ok: false, error: expect.stringContaining("another open application for this card") });
  });
});

describe("reference-key trigger", () => {
  it("exists, and keeps both keys for writes that bypass the app", async () => {
    const [t] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = current_schema() AND c.relname = 'Sale' AND t.tgname = 'Sale_referenceKey'`;
    expect(t.n).toBe(1);
    const lead = await makeLead(asCurrent(admin), agent.id);
    const id = `raw${uid()}`;
    const ref = uid();
    await db.$executeRaw`INSERT INTO "Sale" ("id", "leadId", "productId", "userId", "reference", "updatedAt") VALUES (${id}, ${lead.id}, ${card.id}, ${agent.id}, ${` gr ${ref} `}, now())`;
    expect(await db.sale.findUniqueOrThrow({ where: { id } })).toMatchObject({ referenceKey: `GR${ref.toUpperCase()}`, applicationKey: `GR${ref.toUpperCase()}` });
    await db.$executeRaw`UPDATE "Sale" SET "reference" = NULL, "status" = 'REJECTED' WHERE "id" = ${id}`;
    expect(await db.sale.findUniqueOrThrow({ where: { id } })).toMatchObject({ referenceKey: null, applicationKey: id });
  });

  it("the repair migration restores a dropped trigger and reports duplicate references, once", async () => {
    const [l1, l2] = [await makeLead(asCurrent(admin), agent.id), await makeLead(asCurrent(admin), agent.id)];
    const key = `DUP${uid()}`.toUpperCase();
    await db.$executeRawUnsafe(`DROP TRIGGER "Sale_referenceKey" ON "Sale"`);
    const ids = [`dupa${uid()}`, `dupb${uid()}`];
    try {
      await db.$executeRaw`INSERT INTO "Sale" ("id", "leadId", "productId", "userId", "status", "reference", "sentAt", "updatedAt")
        VALUES (${ids[0]}, ${l1.id}, ${card.id}, ${agent.id}, 'APPROVED', ${key.toLowerCase().replace(/^dup/, "dup ")}, now() - interval '2 days', now()),
               (${ids[1]}, ${l2.id}, ${card.id}, ${agent.id}, 'REJECTED', ${key}, now() - interval '1 day', now())`;
      expect((await db.sale.findMany({ where: { id: { in: ids } } })).every((s) => s.referenceKey === null)).toBe(true);
    } finally {
      const file = "prisma/migrations/20261128180000_sale_reapplications_and_reference_repair/migration.sql";
      for (let i = 0; i < 2; i++) execFileSync("npx", ["prisma", "db", "execute", "--url", process.env.DATABASE_URL!, "--file", file], { stdio: "ignore" });
    }
    const [a, b] = await Promise.all(ids.map((id) => db.sale.findUniqueOrThrow({ where: { id } })));
    expect(a).toMatchObject({ referenceKey: key, applicationKey: key });
    expect(b).toMatchObject({ referenceKey: null, applicationKey: ids[1] });
    const notes = await db.auditLog.findMany({ where: { action: "sale.reference_duplicate", entityId: { in: ids } } });
    expect(notes).toHaveLength(1);
    expect(notes[0].entityId).toBe(ids[1]);
    expect(JSON.parse(notes[0].meta!)).toMatchObject({ heldBy: ids[0] });
    // trigger is back
    const s = await db.sale.update({ where: { id: ids[1] }, data: { reference: `${key}X` } });
    expect(s.referenceKey).toBe(`${key}X`);
  });
});

describe("AuditLog retention", () => {
  it("prunes ordinary entries past the retention, keeps security records, recent entries and alerts", async () => {
    const old = new Date(Date.now() - 3 * 365 * 86_400_000);
    const tag = uid();
    const mk = (action: string, createdAt: Date, meta: string | null = null) => db.auditLog.create({ data: { action, entity: "test", entityId: tag, createdAt, meta } });
    await mk("lead.call_logged", old);
    await mk("sale.status", old);
    await mk("login.success", old);
    await mk("payout.create", old);
    await mk("team.something", old, '{"alert":true}');
    await mk("lead.call_logged", new Date());
    const removed = await pruneAuditLog({ force: true });
    expect(removed).toBeGreaterThanOrEqual(2);
    const left = await db.auditLog.findMany({ where: { entityId: tag }, select: { action: true, createdAt: true } });
    expect(left.map((l) => l.action).sort()).toEqual(["lead.call_logged", "login.success", "payout.create", "team.something"]);
    expect(left.find((l) => l.action === "lead.call_logged")!.createdAt.getTime()).toBeGreaterThan(Date.now() - 86_400_000);
    // Not again the same day (unless forced).
    await mk("lead.call_logged", old);
    expect(await pruneAuditLog()).toBe(0);
  });

  it("AUDIT_RETENTION_MONTHS=0 keeps everything", async () => {
    vi.stubEnv("AUDIT_RETENTION_MONTHS", "0");
    const tag = uid();
    await db.auditLog.create({ data: { action: "lead.call_logged", entity: "test", entityId: tag, createdAt: new Date(Date.now() - 5 * 365 * 86_400_000) } });
    expect(await pruneAuditLog({ force: true })).toBe(0);
    expect(await db.auditLog.count({ where: { entityId: tag } })).toBe(1);
    vi.unstubAllEnvs();
  });
});
