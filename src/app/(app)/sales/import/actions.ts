"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { normalizePhone } from "@/lib/phone";
import { phoneHash } from "@/lib/leads";
import { SALE_STATUS_LABEL, type SaleStatus } from "@/lib/constants";
import {
  addToTotals, emptyTotals, isDecided, isDowngrade, maskedPhoneHint, normRef, parseAmount, parseReportDate, productScore, resolveStatus,
  type Totals,
} from "@/lib/gromo-report";
import { formatINR } from "@/lib/format";
import { statusKey } from "@/lib/report-columns";
import { istMonthKey, planSaleChange, recoveryAfter, shareFor, type SaleChange, type SaleMoney } from "@/lib/sales-core";
import { lastApprovals, paidInMonth, shareInMonth, syncLeadStatus } from "@/lib/sales";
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
  by: "reference" | "phone";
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
/** Agent share a report takes back from one month, and what must be recovered if it was already paid. */
export type Clawback = { agentId: string; agent: string; month: string; removed: number; paid: number; recover: number };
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

  const [byRefSales, leads] = await Promise.all([
    refs.length ? loadSales({ OR: [{ reference: { in: refs, mode: "insensitive" } }, { id: { in: rawRefs } }] }) : Promise.resolve([] as SaleRow[]),
    hashes.length ? db.lead.findMany({ where: { phoneHash: { in: hashes } }, select: { id: true, phoneHash: true } }) : Promise.resolve([]),
  ]);
  const byPhoneSales = leads.length ? await loadSales({ leadId: { in: leads.map((l) => l.id) } }) : [];
  // What a reversed sale had when it was last approved, so re-approving it works exactly like the Update dialog.
  const previous = await lastApprovals([...new Set([...byRefSales, ...byPhoneSales].filter((s) => s.status !== "APPROVED").map((s) => s.id))]);

  const refMap = new Map<string, SaleRow[]>();
  for (const s of byRefSales) {
    for (const k of [s.reference ? normRef(s.reference) : null, normRef(s.id)]) {
      if (!k) continue;
      refMap.set(k, [...(refMap.get(k) ?? []), s]);
    }
  }
  const leadSales = new Map<string, SaleRow[]>();
  for (const s of byPhoneSales) leadSales.set(s.lead.phoneHash, [...(leadSales.get(s.lead.phoneHash) ?? []), s]);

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
    let by: "reference" | "phone" = "reference";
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
    if (!sale && ph) {
      by = "phone";
      const c = leadSales.get(ph.hash) ?? [];
      if (c.length === 1) sale = c[0];
      else if (c.length > 1) {
        const scored = c.map((s) => ({ s, n: productScore(r.product, s.product) })).sort((a, b) => b.n - a.n);
        if (scored[0].n > 0 && scored[0].n > (scored[1]?.n ?? 0)) sale = scored[0].s;
        else {
          unmatched.push({ ...base, reason: `Customer has ${c.length} cards in progress and the card name does not say which one. Add the reference in Sales.` });
          continue;
        }
      }
    }
    if (!sale) {
      addToTotals(notInCrm, to, parseAmount(r.payout));
      const readable = !(to === "APPROVED" && r.payout.trim() && parseAmount(r.payout) == null);
      const findable = !!r.reference || !!ph || !!maskedPhoneHint(r.phone);
      unmatched.push({
        ...base,
        phoneLast4: base.phoneLast4 || maskedPhoneHint(r.phone) || "",
        reason: !findable ? "No reference or mobile number" : readable ? "No matching sale in the CRM" : `No matching sale, and payout "${r.payout.slice(0, 24)}" could not be read as an amount`,
        creatable: findable && readable,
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
    const prev = previous.get(sale.id);
    const change = planSaleChange(sale, to, {
      commission: sale.product.commission,
      sharePercent: shareFor(sale.user),
      earning: explicit,
      lastEarning: explicit == null ? prev?.earning : null,
      lastApprovedAt: prev?.decidedAt,
      date,
    });
    const next = change.next;
    const setReference = by === "phone" && r.reference && !sale.reference ? normRef(r.reference) : null;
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
        : (prev?.earning ?? 0) > 0 ? "restored"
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
 * Agent share the updates take away, per agent and month (approved sales count by
 * decision date), and how much of it was already paid out and must be recovered.
 * Same rule as the manual Update dialog.
 */
async function clawbacksFor(updates: Internal[]): Promise<Clawback[]> {
  const net = new Map<string, { agentId: string; agent: string; month: string; delta: number }>();
  for (const u of updates) {
    for (const m of u.change.moves) {
      const k = `${u.sale.userId}|${m.month}`;
      const e = net.get(k) ?? { agentId: u.sale.userId, agent: u.sale.user.name, month: m.month, delta: 0 };
      e.delta += m.delta;
      net.set(k, e);
    }
  }
  const losses = [...net.values()].filter((e) => e.delta < 0 && e.agentId);
  const out = await Promise.all(
    losses.map(async (e) => {
      const [share, paid] = await Promise.all([shareInMonth(e.agentId, e.month), paidInMonth(e.agentId, e.month)]);
      return { agentId: e.agentId, agent: e.agent, month: e.month, removed: -e.delta, paid, recover: recoveryAfter(share, paid, e.delta) };
    }),
  );
  return out.sort((a, b) => b.recover - a.recover || b.removed - a.removed || a.agent.localeCompare(b.agent) || a.month.localeCompare(b.month));
}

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
    };
  });
}

export async function applyReport(rows: ReportRow[], options: ReportOptions = {}) {
  return run(async () => {
    const user = await actionUser(["ADMIN"]);
    const parsed = rowsSchema.parse(rows);
    const opts = optionsSchema.parse(options);
    // Re-plan against the database as it is right now, so nothing stale is applied.
    const p = await plan(parsed, opts);
    if (p.unknownStatuses.length) throw new Error("Some statuses are still not recognised. Choose what they mean (or Skip) and preview again.");

    // A reference can belong to one sale only.
    const newRefs = p.updates.flatMap((u) => (u.setReference ? [u.setReference] : []));
    const taken = newRefs.length ? new Set((await db.sale.findMany({ where: { reference: { in: newRefs } }, select: { reference: true } })).map((s) => s.reference)) : new Set<string | null>();

    let changed = 0;
    let corrections = 0;
    const CHUNK = 100;
    for (let i = 0; i < p.updates.length; i += CHUNK) {
      const chunk = p.updates.slice(i, i + CHUNK);
      await db.$transaction(
        async (tx) => {
          for (const u of chunk) {
            const next = u.change.next;
            const ref = u.setReference && !taken.has(u.setReference) ? u.setReference : null;
            if (ref) taken.add(ref);
            await tx.sale.update({
              where: { id: u.saleId },
              data: {
                status: next.status,
                earning: next.earning,
                agentPayout: next.agentPayout,
                appliedAt: next.appliedAt,
                decidedAt: next.decidedAt,
                source: "REPORT",
                ...(ref ? { reference: ref } : {}),
              },
            });
          }
          const statusChanges = chunk.filter((u) => u.from !== u.to);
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
          const moneyChanges = chunk.filter((u) => u.change.reversing || u.change.lowering || u.change.restoring || (u.sale.earning > 0 && u.change.next.earning !== u.sale.earning));
          if (moneyChanges.length) {
            await tx.auditLog.createMany({
              data: moneyChanges.map((u) => ({
                userId: user.id,
                action: "sale.report",
                entity: "sale",
                entityId: u.saleId,
                meta: JSON.stringify({
                  from: u.from,
                  to: u.to,
                  row: u.row,
                  ...(u.sale.earning > 0 ? { previousEarning: u.sale.earning } : {}),
                  ...(u.from === "APPROVED" && u.sale.decidedAt && (u.change.reversing || u.change.lowering) ? { previousDecidedAt: u.sale.decidedAt.toISOString() } : {}),
                  agentId: u.sale.userId,
                  shareMoves: u.change.moves,
                }),
              })),
            });
          }
          for (const leadId of new Set(chunk.map((u) => u.leadId))) await syncLeadStatus(leadId, tx);
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
      changed += chunk.length;
      corrections += chunk.filter((u) => u.correction).length;
    }

    await audit(user.id, "sale.report_import", "sale", undefined, {
      rows: parsed.length,
      updated: changed,
      unchanged: p.unchanged,
      held: p.held.length,
      unmatched: p.unmatched.length,
      corrections,
      allowCorrections: opts.allowCorrections,
      mappedStatuses: Object.keys(opts.statusMap).length,
      ...(p.clawbacks.length ? { removedShare: p.clawbacks.reduce((n, c) => n + c.removed, 0), toRecover: p.clawbacks.reduce((n, c) => n + c.recover, 0) } : {}),
    });
    for (const path of ["/sales", "/earnings", "/leaderboard", "/dashboard", "/leads"]) revalidatePath(path);
    return { updated: changed, unchanged: p.unchanged, held: p.held.length, unmatched: p.unmatched.length, corrections };
  });
}
