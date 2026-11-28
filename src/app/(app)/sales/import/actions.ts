"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { normalizePhone } from "@/lib/phone";
import { phoneHash } from "@/lib/leads";
import { SALE_STATUS_LABEL, type SaleStatus } from "@/lib/constants";
import {
  addToTotals, bestProduct, emptyTotals, isDecided, isDowngrade, maskedPhoneHint, normRef, parseAmount, parseReportDate, pickSaleFor, productScore, resolveStatus,
  type Totals,
} from "@/lib/gromo-report";
import { formatINR } from "@/lib/format";
import { statusKey } from "@/lib/report-columns";
import { Prisma } from "@prisma/client";
import {
  addedOverpayment, correctionMoves, istMonthKey, planSaleChange, rememberApproval, shareFor, type ApprovalMemory, type SaleChange, type SaleMoney,
} from "@/lib/sales-core";
import { isReferenceClash, salesByReference, syncLeadStatuses } from "@/lib/sales";
import { ledgerBalances, ledgerTransaction } from "@/lib/earnings";
import { clientInfo } from "@/lib/request";
import { optionsSchema, rowsSchema, type ReportOptions, type ReportRow } from "./schema";
export type { ReportOptions, ReportRow };

export type PlanRow = {
  row: number;
  saleId: string;
  leadName: string;
  card: string;
  agent: string;
  from: SaleStatus;
  to: SaleStatus;
  /** GroMo payout after the update (Approved only). */
  earning: number | null;
  /** Where the payout figure comes from. */
  earningFrom: "report" | "kept" | "restored" | "card" | null;
  /** Month (YYYY-MM) the earning is counted in, for approvals. */
  countsIn: string | null;
  /** "last4" = masked mobile (last 4 digits) plus the card name: check these rows. */
  by: "reference" | "phone" | "last4";
  /** This row reverses a decided sale (only applied when corrections are allowed). */
  correction: boolean;
  /** Money already recorded for the agent that this row takes away. */
  removes: number;
};
export type HeldRow = PlanRow & { reason: string };
export type UnmatchedRow = {
  row: number;
  reference: string;
  phoneLast4: string;
  status: string;
  reason: string;
  /** No sale in the CRM for a row we understood: the admin can create one from it. */
  creatable?: boolean;
};
/**
 * Agent share a report takes back from one agent, and what must be recovered. Uses the
 * same net ledger as the payout sheet (every month, carry included): `recover` is only
 * the overpayment this report ADDS, not money already overpaid before it.
 */
export type Clawback = {
  agentId: string;
  agent: string;
  /** Months the share is taken back from (YYYY-MM). */
  months: string[];
  removed: number;
  /** Share the same report adds for this agent (new approvals), which offsets the loss. */
  added: number;
  /** Net balance before applying: positive = still owed to the agent, negative = already overpaid. */
  balance: number;
  recover: number;
};
export type ReportTotals = {
  /** Every row whose status is understood. */
  report: Totals;
  /** Rows with no sale in the CRM (the gap that "Create sale" closes). */
  notInCrm: Totals;
  /** The matched sales as they are in the CRM now, and after applying. */
  crmNow: Totals;
  crmAfter: Totals;
};
export type UnknownStatus = { key: string; text: string; rows: number };
export type Preview = {
  total: number;
  updates: PlanRow[];
  unchanged: number;
  held: HeldRow[];
  unmatched: UnmatchedRow[];
  unknownStatuses: UnknownStatus[];
  clawbacks: Clawback[];
  totals: ReportTotals;
  /** What this preview would do, hashed. Apply refuses when the report no longer plans exactly this. */
  fingerprint: string;
};
export type ApplyResult = {
  updated: number;
  unchanged: number;
  held: number;
  unmatched: number;
  corrections: number;
  /** Overpayment this import added, to be recovered from agents (the preview's clawback total). */
  recover: number;
  /** Agents it is to be recovered from. */
  recoverAgents: number;
};

const include = {
  lead: { select: { id: true, name: true, phoneHash: true, phoneLast4: true } },
  product: { select: { name: true, bank: true, commission: true } },
  user: { select: { id: true, name: true, payoutShare: true, role: true } },
} as const;

type SaleRow = Awaited<ReturnType<typeof loadSales>>[number];
function loadSales(where: object) {
  return db.sale.findMany({ where, include, orderBy: [{ sentAt: "desc" }, { id: "asc" }] });
}

type Internal = PlanRow & { sale: SaleRow; change: SaleChange; setReference: string | null; leadId: string };

/** One pass over the file, with three batched queries regardless of its size. */
async function plan(rows: z.infer<typeof rowsSchema>, options: z.infer<typeof optionsSchema>) {
  // References are compared in one spelling (upper case, no spaces), however they were typed.
  const rawRefs = [...new Set(rows.map((r) => r.reference).filter(Boolean))];
  const refs = [...new Set(rawRefs.flatMap((r) => [r, normRef(r)]))];
  const hashByRow = rows.map((r) => {
    const n = normalizePhone(r.phone);
    return n ? { last4: n.slice(-4), hash: phoneHash(n) } : null;
  });
  const hashes = [...new Set(hashByRow.flatMap((h) => (h ? [h.hash] : [])))];
  // Masked mobiles ("XXXXXX1234"): matched on the last 4 digits plus the card name, only when nothing else matches.
  const hints = [...new Set(rows.flatMap((r, i) => (!hashByRow[i] && r.product ? [maskedPhoneHint(r.phone)] : [])).filter((h): h is string => !!h))];

  const [refIds, leads] = await Promise.all([
    salesByReference(refs),
    hashes.length ? db.lead.findMany({ where: { phoneHash: { in: hashes } }, select: { id: true, phoneHash: true } }) : Promise.resolve([]),
  ]);
  const [byRefSales, byPhoneSales, byHintSales] = await Promise.all([
    refs.length ? loadSales({ id: { in: [...new Set([...refIds.map((r) => r.id), ...rawRefs])] } }) : Promise.resolve([] as SaleRow[]),
    leads.length ? loadSales({ leadId: { in: leads.map((l) => l.id) } }) : Promise.resolve([] as SaleRow[]),
    hints.length ? loadSales({ reference: null, lead: { phoneLast4: { in: hints } } }) : Promise.resolve([] as SaleRow[]),
  ]);
  // The card "Create sale" would pick for a row (the same guess as the dialog), to tell whether creating it can succeed.
  const products = rows.some((r) => r.product) ? await db.product.findMany({ where: { active: true }, select: { id: true, name: true, bank: true } }) : [];

  const refMap = new Map<string, SaleRow[]>();
  for (const s of byRefSales) {
    for (const k of [s.reference ? normRef(s.reference) : null, normRef(s.id)]) {
      if (!k) continue;
      refMap.set(k, [...(refMap.get(k) ?? []), s]);
    }
  }
  const leadSales = new Map<string, SaleRow[]>();
  for (const s of byPhoneSales) leadSales.set(s.lead.phoneHash, [...(leadSales.get(s.lead.phoneHash) ?? []), s]);
  const hintSales = new Map<string, SaleRow[]>();
  for (const s of byHintSales) hintSales.set(s.lead.phoneLast4, [...(hintSales.get(s.lead.phoneLast4) ?? []), s]);

  const updates: Internal[] = [];
  const held: (Internal & { reason: string })[] = [];
  const unmatched: UnmatchedRow[] = [];
  const unknown = new Map<string, UnknownStatus>();
  const seen = new Map<string, { to: SaleStatus; base: { row: number; reference: string; phoneLast4: string; status: string }; conflict: boolean; payout: number | null }>();
  /** Matched sales and their state after this report (undefined = unchanged). */
  const matched = new Map<string, { sale: SaleRow; after?: SaleMoney }>();
  const report = emptyTotals();
  const notInCrm = emptyTotals();
  let unchanged = 0;

  for (const [i, r] of rows.entries()) {
    const rowNo = i + 2; // header is row 1
    const ph = hashByRow[i];
    const base = { row: rowNo, reference: r.reference, phoneLast4: ph?.last4 ?? "", status: r.status };

    // ---- status: strict parser first, then the admin's own mapping -------
    const resolved = resolveStatus(r.status, options.statusMap);
    if (resolved === "empty") {
      unmatched.push({ ...base, reason: "Status column is empty" });
      continue;
    }
    if (resolved === "unknown") {
      const key = statusKey(r.status);
      const u = unknown.get(key) ?? { key, text: r.status.slice(0, 60), rows: 0 };
      u.rows++;
      unknown.set(key, u);
      unmatched.push({ ...base, reason: "Status not recognised. Choose what it means above." });
      continue;
    }
    if (resolved === "skip") {
      unmatched.push({ ...base, reason: "Skipped (you chose to ignore this status)" });
      continue;
    }
    const to: SaleStatus = resolved;
    addToTotals(report, to, parseAmount(r.payout));

    // ---- find the sale ----------------------------------------------------
    let sale: SaleRow | null = null;
    let by: PlanRow["by"] = "reference";
    if (r.reference) {
      const c = refMap.get(normRef(r.reference)) ?? [];
      sale = c.length > 1 ? [...c].sort((a, b) => productScore(r.product, b.product) - productScore(r.product, a.product))[0] : (c[0] ?? null);
      // A reference typed onto the wrong sale must not move someone else's approval:
      // when the row also has a mobile number it has to be the same customer.
      const last4 = (r.phone.match(/\d/g) ?? []).join("").slice(-4);
      if (sale && !ph && last4.length === 4 && /\d{4}$/.test(r.phone.trim()) && sale.lead.phoneLast4 !== last4) {
        unmatched.push({ ...base, reason: "Reference is saved on a sale whose mobile number ends differently. Check it in Sales." });
        continue;
      }
      if (sale && ph && sale.lead.phoneHash !== ph.hash) {
        unmatched.push({ ...base, reason: "Reference is saved on a different customer's sale. Check it in Sales." });
        continue;
      }
    }
    // No sale holds this reference. A mobile number may still find it, but only among sales that have
    // no reference yet (one with a different reference is another application) and, when the row names
    // a card, only for that card. Anything else is "not in the CRM" and can be created.
    const hint = !ph ? maskedPhoneHint(r.phone) : null;
    let ambiguous: string | null = null;
    if (!sale && (ph || hint)) {
      by = ph ? "phone" : "last4";
      const pool = ph ? (leadSales.get(ph.hash) ?? []) : (hintSales.get(hint!) ?? []);
      const pick = pickSaleFor(r, pool, { requireCard: !ph });
      if (pick && "sale" in pick) sale = pick.sale;
      else if (pick) {
        ambiguous = ph
          ? `Customer has ${pick.ambiguous} cards in progress and the card name does not say which one. Add the reference in Sales.`
          : `${pick.ambiguous} sales match the last 4 digits ${hint} and this card. Add the reference in Sales.`;
      }
    }
    if (ambiguous) {
      unmatched.push({ ...base, phoneLast4: base.phoneLast4 || hint || "", reason: ambiguous });
      continue;
    }
    if (!sale) {
      addToTotals(notInCrm, to, parseAmount(r.payout));
      const readable = !(to === "APPROVED" && r.payout.trim() && parseAmount(r.payout) == null);
      // A masked mobile alone is matched later by its last 4 digits plus the card name, so it needs a card name.
      const findable = !!r.reference || !!ph || (!!hint && !!r.product);
      // Applications are keyed by reference, so a customer can re-apply for a card under a new reference.
      // Only a live sale for the card WITHOUT a reference stops a new one: the row is most likely that sale.
      const card = ph && r.product ? bestProduct(r.product, products) : null;
      const sameCard = card ? (leadSales.get(ph!.hash) ?? []).filter((s) => s.productId === card.id) : [];
      const blocking = sameCard.find((s) => s.applicationKey === "");
      const earlierApp = sameCard.find((s) => s.reference);
      const cardName = (s: SaleRow) => `${s.product.bank} ${s.product.name}`;
      unmatched.push({
        ...base,
        phoneLast4: base.phoneLast4 || hint || "",
        reason: !findable
          ? hint ? "Only the last 4 digits and no card name or reference, so this row could never be matched again" : "No reference or mobile number"
          : !readable ? `No matching sale, and payout "${r.payout.slice(0, 24)}" could not be read as an amount`
          : blocking ? `Customer has a ${cardName(blocking)} sale without a reference (${SALE_STATUS_LABEL[blocking.status as SaleStatus]}). This row is probably that application: add the reference to it in Sales and preview again.`
          : earlierApp ? `No sale with this reference. The customer applied for the ${cardName(earlierApp)} before (reference ${earlierApp.reference}, ${SALE_STATUS_LABEL[earlierApp.status as SaleStatus]}), so this is a new application. Create the sale for it.`
          : "No matching sale in the CRM",
        creatable: findable && readable && !blocking,
      });
      continue;
    }
    // A payout cell we cannot read is never replaced by a guess (a negative figure is a recovery, not income).
    if (to === "APPROVED" && r.payout.trim() && parseAmount(r.payout) == null) {
      unmatched.push({ ...base, reason: `Payout "${r.payout.slice(0, 24)}" could not be read as an amount. Nothing was changed; update this sale in Sales.` });
      continue;
    }
    const earlier = seen.get(sale.id);
    if (earlier) {
      if (earlier.to === to && earlier.payout === (parseAmount(r.payout) ?? null)) {
        unmatched.push({ ...base, reason: "Duplicate row (this sale already appears earlier in the file)" });
      } else {
        // Two rows disagree about the same sale: applying either one would be a guess.
        for (const list of [updates, held]) {
          const at = list.findIndex((u) => u.saleId === sale.id);
          if (at >= 0) list.splice(at, 1);
        }
        matched.set(sale.id, { sale });
        if (!earlier.conflict) unmatched.push({ ...earlier.base, reason: `Conflicts with row ${rowNo} (same sale, different status or payout). Nothing was changed; update this sale in Sales.` });
        earlier.conflict = true;
        unmatched.push({ ...base, reason: `Conflicts with row ${earlier.base.row} (same sale, different status or payout). Nothing was changed; update this sale in Sales.` });
      }
      continue;
    }
    const mark = { to, base, conflict: false, payout: parseAmount(r.payout) ?? null };
    seen.set(sale.id, mark);
    matched.set(sale.id, { sale });

    // ---- what would change ------------------------------------------------
    const from = sale.status as SaleStatus;
    const paid = parseAmount(r.payout);
    // An empty or zero payout cell means "not in the report", never "pay nothing".
    const explicit = to === "APPROVED" && paid != null && paid > 0 ? paid : null;
    // A decision can never be dated before the link was sent (that would move money into a month
    // that may already be settled); an unreadable date means "today", shown in the preview.
    const reportDate = parseReportDate(r.date);
    const floor = sale.appliedAt && sale.appliedAt > sale.sentAt ? sale.appliedAt : sale.sentAt;
    const date = reportDate && reportDate < floor ? floor : reportDate;
    // What a reversed sale had when it was last approved, so re-approving it works exactly like the Update dialog.
    const change = planSaleChange(sale, to, {
      commission: sale.product.commission,
      sharePercent: shareFor(sale.user),
      earning: explicit,
      lastEarning: explicit == null ? sale.previousEarning : null,
      lastApprovedAt: sale.previousDecidedAt,
      date,
    });
    const next = change.next;
    const setReference = by !== "reference" && r.reference && !sale.reference ? normRef(r.reference) : null;
    // Lowering money that is already recorded is as serious as reversing the status.
    const lowers = change.lowering;
    const correction = isDowngrade(from, to) || lowers;
    const row: Internal = {
      row: rowNo,
      saleId: sale.id,
      leadId: sale.lead.id,
      leadName: sale.lead.name,
      card: `${sale.product.bank} ${sale.product.name}`,
      agent: sale.user.name,
      from,
      to,
      earning: to === "APPROVED" ? next.earning : null,
      earningFrom:
        to !== "APPROVED" ? null
        : explicit != null ? "report"
        : from === "APPROVED" && sale.earning > 0 ? "kept"
        : (sale.previousEarning ?? 0) > 0 ? "restored"
        : "card",
      countsIn: to === "APPROVED" && next.decidedAt ? istMonthKey(next.decidedAt) : null,
      by,
      correction,
      removes: change.removedShare,
      sale,
      change,
      setReference,
    };
    if (from === to && next.earning === sale.earning && !setReference) {
      unchanged++;
      continue;
    }
    if (correction && !options.allowCorrections) {
      held.push({
        ...row,
        reason: lowers
          ? `Report payout ${formatINR(next.earning)} is lower than the ${formatINR(sale.earning)} already recorded${sale.agentPayout > 0 ? " (the agent may already be paid)" : ""}. Not changed unless you allow corrections.`
          : isDecided(from)
          ? `Already ${SALE_STATUS_LABEL[from]} in the CRM. Not changed unless you allow status corrections.`
          : "The report is behind the CRM. Not changed unless you allow status corrections.",
      });
      continue;
    }
    updates.push(row);
  }

  // ---- totals: the matched sales now and after applying ----------------------
  for (const u of updates) matched.set(u.saleId, { sale: u.sale, after: u.change.next });
  const crmNow = emptyTotals();
  const crmAfter = emptyTotals();
  for (const { sale, after } of matched.values()) {
    addToTotals(crmNow, sale.status, sale.earning);
    addToTotals(crmAfter, (after ?? sale).status, (after ?? sale).earning);
  }

  return {
    updates,
    held,
    unmatched,
    unknownStatuses: [...unknown.values()].sort((a, b) => b.rows - a.rows),
    unchanged,
    clawbacks: await clawbacksFor(updates),
    totals: { report, notInCrm, crmNow, crmAfter },
  };
}

/**
 * Agent share the updates take away, per agent, and how much of it must be recovered.
 * Same net ledger (all months, carry included) and the same rule as the Update dialog:
 * only the overpayment this report adds counts, after any approvals it adds for the agent.
 */
async function clawbacksFor(updates: Internal[], tx?: Prisma.TransactionClient): Promise<Clawback[]> {
  const per = new Map<string, { agentId: string; agent: string; months: Set<string>; removed: number; added: number }>();
  for (const u of updates) {
    if (!u.change.moves.length) continue;
    const e = per.get(u.sale.userId) ?? { agentId: u.sale.userId, agent: u.sale.user.name, months: new Set<string>(), removed: 0, added: 0 };
    for (const m of u.change.moves) {
      if (m.delta < 0) {
        e.removed -= m.delta;
        e.months.add(m.month);
      } else e.added += m.delta;
    }
    per.set(u.sale.userId, e);
  }
  const losers = [...per.values()].filter((e) => e.removed > 0);
  const ledger = await ledgerBalances(losers.map((e) => e.agentId), null, tx);
  return losers
    .map((e) => {
      const balance = ledger.get(e.agentId)?.balance ?? 0;
      return { agentId: e.agentId, agent: e.agent, months: [...e.months].sort(), removed: e.removed, added: e.added, balance, recover: addedOverpayment(balance, e.added - e.removed) };
    })
    .sort((a, b) => b.recover - a.recover || b.removed - a.removed || a.agent.localeCompare(b.agent));
}

type Plan = Awaited<ReturnType<typeof plan>>;

/**
 * Everything the admin sees in a preview and that Apply would do: which sales change and how (status,
 * payout, agent share, month, reference), what is held back or unmatched, and every agent's clawback with
 * the balance it was judged on. Timestamps are left out (only the month a payout counts in matters).
 */
function fingerprintOf(p: Pick<Plan, "updates" | "held" | "unmatched" | "unchanged" | "clawbacks">): string {
  const data = {
    u: p.updates.map((u) => [u.saleId, u.sale.userId, u.from, u.to, u.earning, u.change.next.agentPayout, u.countsIn, u.setReference, u.correction, u.removes]),
    h: p.held.map((h) => [h.saleId, h.reason]),
    m: p.unmatched.map((m) => [m.row, m.reason, !!m.creatable]),
    n: p.unchanged,
    c: p.clawbacks.map((c) => [c.agentId, c.removed, c.added, c.balance, c.recover]),
  };
  return createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 32);
}

const sameClawbacks = (a: Clawback[], b: Clawback[]) =>
  JSON.stringify(a.map((c) => [c.agentId, c.balance, c.recover])) === JSON.stringify(b.map((c) => [c.agentId, c.balance, c.recover]));

const fingerprintSchema = z.string().regex(/^[0-9a-f]{32}$/, "Preview the report first");
const CHANGED = "The report or the sales changed since the preview (for example a payment was recorded, or a sale was updated). Nothing was changed. Preview again and check the figures before applying.";

const publicRow = ({ sale: _s, change: _c, setReference: _r, leadId: _l, ...m }: Internal): PlanRow => m;

export async function previewReport(rows: ReportRow[], options: ReportOptions = {}) {
  return run(async (): Promise<Preview> => {
    await actionUser(["ADMIN"]);
    const parsed = rowsSchema.parse(rows);
    const p = await plan(parsed, optionsSchema.parse(options));
    return {
      total: parsed.length,
      updates: p.updates.map(publicRow),
      unchanged: p.unchanged,
      held: p.held.map(({ reason, ...h }) => ({ ...publicRow(h), reason })),
      unmatched: p.unmatched,
      unknownStatuses: p.unknownStatuses,
      clawbacks: p.clawbacks,
      totals: p.totals,
      fingerprint: fingerprintOf(p),
    };
  });
}

/**
 * Applies exactly what the preview showed: `fingerprint` comes from that preview. The report is planned again
 * against the database as it is now and applied only when the plan is still the same, and the clawbacks are
 * checked once more inside the transaction, after the agents are locked (the ledger rule, src/lib/earnings.ts).
 */
export async function applyReport(rows: ReportRow[], options: ReportOptions, fingerprint: string) {
  return run(async (): Promise<ApplyResult> => {
    const user = await actionUser(["ADMIN"]);
    const parsed = rowsSchema.parse(rows);
    const opts = optionsSchema.parse(options);
    const seenFingerprint = fingerprintSchema.parse(fingerprint);
    // Re-plan against the database as it is right now, so nothing stale is applied.
    const p = await plan(parsed, opts);
    if (p.unknownStatuses.length) throw new Error("Some statuses are still not recognised. Choose what they mean (or Skip) and preview again.");
    if (fingerprintOf(p) !== seenFingerprint) throw new Error(CHANGED);
    const recover = p.clawbacks.reduce((n, c) => n + c.recover, 0);

    const { ip } = await clientInfo().catch(() => ({ ip: "system" }));
    const corrections = p.updates.filter((u) => u.correction).length;
    // All of it or nothing: one transaction, so a failure can never leave a report half applied.
    try {
      await ledgerTransaction(
        p.updates.map((u) => u.sale.userId),
        async (tx) => {
          // The agents are locked now: a payment recorded since the plan was made would change a clawback.
          if (p.clawbacks.length && !sameClawbacks(await clawbacksFor(p.updates, tx), p.clawbacks)) throw new ReportChanged();
          // A reference can belong to one sale only (any spelling), checked inside the transaction
          // (and enforced by the unique referenceKey index if another write races this one).
          const newRefs = p.updates.flatMap((u) => (u.setReference ? [u.setReference] : []));
          const taken = new Set((await salesByReference(newRefs, tx)).map((s) => s.ref));
          const writes: SaleWrite[] = p.updates.map((u) => {
            const ref = u.setReference && !taken.has(u.setReference) ? u.setReference : null;
            if (ref) taken.add(ref);
            return { u, ref, memory: rememberApproval(u.sale, u.change) };
          });
          // Set-based, a few statements for the whole file. Each sale only if it is still exactly what
          // the preview was planned on; one stale sale and nothing is applied.
          for (let i = 0; i < writes.length; i += UPDATE_CHUNK) {
            const chunk = writes.slice(i, i + UPDATE_CHUNK);
            if ((await updateSales(tx, chunk)) !== chunk.length) throw new StaleSale();
          }
          // Corrections of recorded money, for the payout sheet's "reversed" column.
          const moves = p.updates.flatMap((u) => correctionMoves(u.sale, u.change).map((m) => ({ saleId: u.saleId, userId: u.sale.userId, month: m.month, delta: m.delta })));
          if (moves.length) await tx.saleMoneyMove.createMany({ data: moves });
          const statusChanges = p.updates.filter((u) => u.from !== u.to);
          if (statusChanges.length) {
            await tx.activity.createMany({
              data: statusChanges.map((u) => ({
                leadId: u.leadId,
                userId: user.id,
                type: "STATUS",
                note: `GroMo report: ${u.card} ${SALE_STATUS_LABEL[u.from]} → ${SALE_STATUS_LABEL[u.to]}`,
              })),
            });
          }
          // Money that is taken away or comes back is remembered: a later re-approval restores the real
          // amount and its first approval month, and the payout sheet shows what was reversed.
          const moneyChanges = p.updates.filter((u) => u.change.reversing || u.change.lowering || u.change.restoring || (u.sale.earning > 0 && u.change.next.earning !== u.sale.earning));
          if (moneyChanges.length) {
            await tx.auditLog.createMany({
              data: moneyChanges.map((u) => ({
                userId: user.id,
                action: "sale.report",
                entity: "sale",
                entityId: u.saleId,
                ip,
                meta: JSON.stringify({
                  from: u.from,
                  to: u.to,
                  row: u.row,
                  ...(u.sale.earning > 0 ? { previousEarning: u.sale.earning } : {}),
                  ...(u.from === "APPROVED" && u.sale.decidedAt && (u.change.reversing || u.change.lowering) ? { previousDecidedAt: u.sale.decidedAt.toISOString() } : {}),
                  agentId: u.sale.userId,
                  shareMoves: correctionMoves(u.sale, u.change),
                }),
              })),
            });
          }
          await syncLeadStatuses(p.updates.map((u) => u.leadId), tx);
          // The summary is part of the same transaction: there is never an import without its record.
          await tx.auditLog.create({
            data: {
              userId: user.id,
              action: "sale.report_import",
              entity: "sale",
              ip,
              meta: JSON.stringify({
                rows: parsed.length,
                updated: p.updates.length,
                unchanged: p.unchanged,
                held: p.held.length,
                unmatched: p.unmatched.length,
                corrections,
                allowCorrections: opts.allowCorrections,
                mappedStatuses: Object.keys(opts.statusMap).length,
                ...(p.clawbacks.length ? { removedShare: p.clawbacks.reduce((n, c) => n + c.removed, 0), toRecover: recover } : {}),
              }).slice(0, 4000),
            },
          });
        },
        { timeout: 120_000 },
      );
    } catch (e) {
      if (e instanceof ReportChanged) throw new Error(CHANGED);
      if (e instanceof StaleSale || isReferenceClash(e)) throw new Error("Some sales were changed while the report was being applied, so nothing was changed. Preview the report again.");
      throw e;
    }
    const changed = p.updates.length;

    for (const path of ["/sales", "/earnings", "/leaderboard", "/dashboard", "/leads"]) revalidatePath(path);
    return {
      updated: changed, unchanged: p.unchanged, held: p.held.length, unmatched: p.unmatched.length, corrections,
      recover, recoverAgents: p.clawbacks.filter((c) => c.recover > 0).length,
    };
  });
}

class StaleSale extends Error {}
class ReportChanged extends Error {}

type SaleWrite = { u: Internal; ref: string | null; memory: ApprovalMemory };
/** Rows per UPDATE statement (about 16 parameters each, well under PostgreSQL's 65,535). */
const UPDATE_CHUNK = 1000;

/** A timestamp parameter compared with / written to a TIMESTAMP(3) column, which holds UTC (as Prisma writes it). */
const ts = (d: Date | null) => Prisma.sql`(${d ? d.toISOString() : null}::timestamptz AT TIME ZONE 'UTC')`;

/**
 * One UPDATE … FROM (VALUES …) for many sales, with the same guard as an optimistic lock: the
 * owner, status, money and decision date the preview planned on. Returns how many rows changed.
 */
async function updateSales(tx: Prisma.TransactionClient, writes: SaleWrite[]): Promise<number> {
  if (!writes.length) return 0;
  const values = writes.map(({ u, ref, memory }) => {
    const n = u.change.next;
    return Prisma.sql`(${u.saleId}::text, ${u.sale.userId}::text, ${u.sale.status}::text, ${u.sale.earning}::int, ${u.sale.agentPayout}::int, ${ts(u.sale.decidedAt)},
      ${n.status}::text, ${n.earning}::int, ${n.agentPayout}::int, ${ts(n.appliedAt)}, ${ts(n.decidedAt)}, ${ref}::text, ${memory.previousEarning}::int, ${ts(memory.previousDecidedAt)})`;
  });
  return tx.$executeRaw`
    UPDATE "Sale" s SET
      "status" = v.status, "earning" = v.earning, "agentPayout" = v.payout, "appliedAt" = v.applied, "decidedAt" = v.decided,
      "reference" = COALESCE(v.ref, s."reference"), "previousEarning" = v.prev_earning, "previousDecidedAt" = v.prev_decided,
      "source" = 'REPORT', "updatedAt" = (now() AT TIME ZONE 'UTC')
    FROM (VALUES ${Prisma.join(values)}) AS v(id, owner, old_status, old_earning, old_payout, old_decided, status, earning, payout, applied, decided, ref, prev_earning, prev_decided)
    WHERE s."id" = v.id AND s."userId" = v.owner AND s."status" = v.old_status AND s."earning" = v.old_earning AND s."agentPayout" = v.old_payout
      AND s."decidedAt" IS NOT DISTINCT FROM v.old_decided AND (v.ref IS NULL OR s."reference" IS NULL)`;
}
