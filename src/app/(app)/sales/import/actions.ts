"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { normalizePhone } from "@/lib/phone";
import { phoneHash } from "@/lib/leads";
import { SALE_STATUSES, SALE_STATUS_LABEL, type SaleStatus } from "@/lib/constants";
import { isDecided, isDowngrade, normRef, parseAmount, parseGromoStatus, parseReportDate } from "@/lib/gromo-report";
import { formatINR } from "@/lib/format";
import { statusKey } from "@/lib/report-columns";
import { nextSaleState, shareFor } from "@/lib/sales-core";
import { syncLeadStatus } from "@/lib/sales";

const rowSchema = z.object({
  reference: z.string().trim().max(120).optional().default(""),
  phone: z.string().trim().max(40).optional().default(""),
  status: z.string().trim().max(80).optional().default(""),
  payout: z.string().trim().max(40).optional().default(""),
  product: z.string().trim().max(160).optional().default(""),
  date: z.string().trim().max(60).optional().default(""),
});
const rowsSchema = z.array(rowSchema).min(1, "The file has no rows").max(5000, "Upload up to 5,000 rows at a time");
const optionsSchema = z.object({
  /** The admin's choice for status texts we do not recognise. Key = statusKey(raw text). */
  statusMap: z.record(z.string().max(80), z.enum([...SALE_STATUSES, "SKIP"])).default({}),
  /** Allow the report to move a sale that is already Approved / Rejected to a different status. */
  allowCorrections: z.boolean().default(false),
});
export type ReportRow = z.input<typeof rowSchema>;
export type ReportOptions = z.input<typeof optionsSchema>;

const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((t) => t.length > 1 && !["card", "credit", "bank", "the"].includes(t));
function productScore(reportName: string, p: { name: string; bank: string }) {
  if (!reportName) return 0;
  const want = tokens(reportName);
  const have = new Set(tokens(`${p.bank} ${p.name}`));
  return want.filter((t) => have.has(t)).length;
}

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
  earningFrom: "report" | "kept" | "card" | null;
  by: "reference" | "phone";
  /** This row reverses a decided sale (only applied when corrections are allowed). */
  correction: boolean;
  /** Money already recorded for the agent that this row takes away. */
  removes: number;
};
export type HeldRow = PlanRow & { reason: string };
export type UnmatchedRow = { row: number; reference: string; phoneLast4: string; status: string; reason: string };
export type UnknownStatus = { key: string; text: string; rows: number };
export type Preview = {
  total: number;
  updates: PlanRow[];
  unchanged: number;
  held: HeldRow[];
  unmatched: UnmatchedRow[];
  unknownStatuses: UnknownStatus[];
};

const include = {
  lead: { select: { id: true, name: true, phoneHash: true, phoneLast4: true } },
  product: { select: { name: true, bank: true, commission: true } },
  user: { select: { name: true, payoutShare: true, role: true } },
} as const;

type SaleRow = Awaited<ReturnType<typeof loadSales>>[number];
function loadSales(where: object) {
  return db.sale.findMany({ where, include, orderBy: [{ sentAt: "desc" }, { id: "asc" }] });
}

type Internal = PlanRow & { sale: SaleRow; date: Date | null; explicit: number | null; setReference: string | null; leadId: string };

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
  let unchanged = 0;

  for (const [i, r] of rows.entries()) {
    const rowNo = i + 2; // header is row 1
    const ph = hashByRow[i];
    const base = { row: rowNo, reference: r.reference, phoneLast4: ph?.last4 ?? "", status: r.status };

    // ---- status: strict parser first, then the admin's own mapping -------
    let to = parseGromoStatus(r.status);
    if (!to) {
      if (!r.status) {
        unmatched.push({ ...base, reason: "Status column is empty" });
        continue;
      }
      const key = statusKey(r.status);
      const choice = options.statusMap[key];
      if (!choice) {
        const u = unknown.get(key) ?? { key, text: r.status.slice(0, 60), rows: 0 };
        u.rows++;
        unknown.set(key, u);
        unmatched.push({ ...base, reason: "Status not recognised. Choose what it means above." });
        continue;
      }
      if (choice === "SKIP") {
        unmatched.push({ ...base, reason: "Skipped (you chose to ignore this status)" });
        continue;
      }
      to = choice;
    }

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
      unmatched.push({ ...base, reason: !r.reference && !ph ? "No reference or valid mobile number" : "No matching sale in the CRM" });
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
        if (!earlier.conflict) unmatched.push({ ...earlier.base, reason: `Conflicts with row ${rowNo} (same sale, different status or payout). Nothing was changed; update this sale in Sales.` });
        earlier.conflict = true;
        unmatched.push({ ...base, reason: `Conflicts with row ${earlier.base.row} (same sale, different status or payout). Nothing was changed; update this sale in Sales.` });
      }
      continue;
    }
    const mark = { to, base, conflict: false, payout: parseAmount(r.payout) ?? null };
    seen.set(sale.id, mark);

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
    const next = nextSaleState(sale, to, { commission: sale.product.commission, sharePercent: shareFor(sale.user), earning: explicit, now: date ?? undefined });
    const setReference = by === "phone" && r.reference && !sale.reference ? normRef(r.reference) : null;
    // Lowering money that is already recorded is as serious as reversing the status.
    const lowers = from === "APPROVED" && to === "APPROVED" && sale.earning > 0 && next.earning < sale.earning;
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
      earningFrom: to !== "APPROVED" ? null : explicit != null ? "report" : from === "APPROVED" && sale.earning > 0 ? "kept" : "card",
      by,
      correction,
      removes: from === "APPROVED" ? Math.max(0, sale.agentPayout - next.agentPayout) : 0,
      sale,
      date,
      explicit,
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
  return { updates, held, unmatched, unknownStatuses: [...unknown.values()].sort((a, b) => b.rows - a.rows), unchanged };
}

const publicRow = ({ sale: _s, date: _d, explicit: _e, setReference: _r, leadId: _l, ...m }: Internal): PlanRow => m;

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
            const next = nextSaleState(u.sale, u.to, {
              commission: u.sale.product.commission,
              sharePercent: shareFor(u.sale.user),
              earning: u.explicit,
              now: u.date ?? undefined,
            });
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
          const reversed = chunk.filter((u) => u.sale.earning > 0 && (u.to !== "APPROVED" || (u.explicit != null && u.explicit !== u.sale.earning)));
          if (reversed.length) {
            // remembered so a later re-approval restores the real amount, and so the change is traceable
            await tx.auditLog.createMany({
              data: reversed.map((u) => ({
                userId: user.id,
                action: "sale.report",
                entity: "sale",
                entityId: u.saleId,
                meta: JSON.stringify({ from: u.from, to: u.to, previousEarning: u.sale.earning, row: u.row }),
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
    });
    for (const path of ["/sales", "/earnings", "/leaderboard", "/dashboard", "/leads"]) revalidatePath(path);
    return { updated: changed, unchanged: p.unchanged, held: p.held.length, unmatched: p.unmatched.length, corrections };
  });
}
