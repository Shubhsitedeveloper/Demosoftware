"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { normalizePhone } from "@/lib/phone";
import { phoneHash } from "@/lib/leads";
import type { SaleStatus } from "@/lib/constants";

const rowSchema = z.object({
  reference: z.string().trim().max(120).optional().default(""),
  phone: z.string().trim().max(40).optional().default(""),
  status: z.string().trim().max(80).optional().default(""),
  payout: z.string().trim().max(40).optional().default(""),
  product: z.string().trim().max(160).optional().default(""),
  date: z.string().trim().max(60).optional().default(""),
});
const rowsSchema = z.array(rowSchema).min(1, "File mein koi row nahi hai").max(5000, "Ek baar mein 5000 rows tak upload karein");
export type ReportRow = z.input<typeof rowSchema>;

function mapStatus(raw: string): SaleStatus | null {
  const s = raw.toLowerCase();
  if (!s) return null;
  if (/(reject|declin|fail|cancel|not approved|ineligible)/.test(s)) return "REJECTED";
  if (/(approv|success|disburs|issued|complete|dispatch|activated|card sent)/.test(s)) return "APPROVED";
  if (/(pending|progress|applied|submitted|under review|processing|kyc|verification|initiated)/.test(s)) return "APPLIED";
  if (/(link|sent|clicked|opened)/.test(s)) return "LINK_SENT";
  return null;
}

function parseAmount(raw: string): number | null {
  const cleaned = raw.replace(/[^\d.]/g, "");
  if (!cleaned) return null;
  const n = Math.round(Number(cleaned));
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? n : null;
}

function parseDate(raw: string): Date | null {
  if (!raw) return null;
  const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  let d: Date;
  if (dmy) {
    const y = Number(dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]);
    d = new Date(Date.UTC(y, Number(dmy[2]) - 1, Number(dmy[1]), 6, 30));
  } else d = new Date(raw);
  if (isNaN(d.getTime()) || d.getTime() > Date.now() + 86400000 || d.getFullYear() < 2015) return null;
  return d;
}

const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((t) => t.length > 1 && !["card", "credit", "bank", "the"].includes(t));
function productScore(reportName: string, p: { name: string; bank: string }) {
  if (!reportName) return 0;
  const want = tokens(reportName);
  const have = new Set(tokens(`${p.bank} ${p.name}`));
  return want.filter((t) => have.has(t)).length;
}

export type MatchedRow = {
  row: number;
  saleId: string;
  leadId: string;
  leadName: string;
  card: string;
  agent: string;
  from: string;
  to: SaleStatus;
  earning: number | null;
  by: "reference" | "phone";
};
export type UnmatchedRow = { row: number; reference: string; phoneLast4: string; status: string; reason: string };
export type Preview = { matched: MatchedRow[]; unmatched: UnmatchedRow[]; total: number };

type Internal = MatchedRow & { agentShare: number; commission: number; date: Date | null; reference: string };

async function match(rows: z.infer<typeof rowsSchema>): Promise<{ matched: Internal[]; unmatched: UnmatchedRow[] }> {
  const matched: Internal[] = [];
  const unmatched: UnmatchedRow[] = [];
  const seen = new Set<string>();
  const include = { lead: { select: { id: true, name: true } }, product: { select: { name: true, bank: true, commission: true } }, user: { select: { name: true, payoutShare: true } } } as const;

  for (const [i, r] of rows.entries()) {
    const rowNo = i + 2; // header is row 1
    const norm = normalizePhone(r.phone);
    const base = { row: rowNo, reference: r.reference, phoneLast4: norm ? norm.slice(-4) : "", status: r.status };
    const to = mapStatus(r.status);
    if (!to) {
      unmatched.push({ ...base, reason: r.status ? `Status "${r.status.slice(0, 30)}" samajh nahi aaya` : "Status column khaali hai" });
      continue;
    }
    let sale = null;
    let by: "reference" | "phone" = "reference";
    if (r.reference) {
      sale = await db.sale.findFirst({ where: { OR: [{ reference: r.reference }, { id: r.reference }] }, include });
    }
    if (!sale && norm) {
      by = "phone";
      const lead = await db.lead.findUnique({ where: { phoneHash: phoneHash(norm) }, select: { id: true } });
      if (lead) {
        const candidates = await db.sale.findMany({ where: { leadId: lead.id }, include, orderBy: { sentAt: "desc" } });
        if (candidates.length) {
          sale = [...candidates].sort((a, b) => productScore(r.product, b.product) - productScore(r.product, a.product))[0];
          if (r.product && productScore(r.product, sale.product) === 0) {
            const any = candidates.some((c) => productScore(r.product, c.product) > 0);
            if (!any && candidates.length > 1) sale = candidates[0];
          }
        }
      }
    }
    if (!sale) {
      unmatched.push({ ...base, reason: !r.reference && !norm ? "Reference ya phone nahi mila" : "CRM mein matching sale nahi mili" });
      continue;
    }
    if (seen.has(sale.id)) {
      unmatched.push({ ...base, reason: "Duplicate row (ye sale pehle hi match ho chuki)" });
      continue;
    }
    seen.add(sale.id);
    matched.push({
      row: rowNo,
      saleId: sale.id,
      leadId: sale.lead.id,
      leadName: sale.lead.name,
      card: `${sale.product.bank} ${sale.product.name}`,
      agent: sale.user.name,
      from: sale.status,
      to,
      earning: to === "APPROVED" ? (parseAmount(r.payout) ?? sale.product.commission) : null,
      by,
      agentShare: sale.user.payoutShare,
      commission: sale.product.commission,
      date: parseDate(r.date),
      reference: r.reference,
    });
  }
  return { matched, unmatched };
}

export async function previewReport(rows: ReportRow[]) {
  return run(async (): Promise<Preview> => {
    await actionUser(["ADMIN"]);
    const parsed = rowsSchema.parse(rows);
    const { matched, unmatched } = await match(parsed);
    return {
      total: parsed.length,
      matched: matched.map(({ agentShare: _a, commission: _c, date: _d, reference: _r, ...m }) => m),
      unmatched,
    };
  });
}

export async function applyReport(rows: ReportRow[]) {
  return run(async () => {
    const user = await actionUser(["ADMIN"]);
    const parsed = rowsSchema.parse(rows);
    const { matched, unmatched } = await match(parsed);
    const now = new Date();
    let changed = 0;
    for (const m of matched) {
      const earning = m.to === "APPROVED" ? (m.earning ?? m.commission) : 0;
      const when = m.date ?? now;
      const existing = await db.sale.findUnique({ where: { id: m.saleId }, select: { appliedAt: true, decidedAt: true, reference: true } });
      await db.$transaction([
        db.sale.update({
          where: { id: m.saleId },
          data: {
            status: m.to,
            earning,
            agentPayout: Math.round((earning * m.agentShare) / 100),
            source: "REPORT",
            reference: existing?.reference || (m.by === "phone" && m.reference ? m.reference : undefined),
            appliedAt: m.to === "LINK_SENT" ? null : (existing?.appliedAt ?? when),
            decidedAt: m.to === "APPROVED" || m.to === "REJECTED" ? (m.from === m.to && existing?.decidedAt ? existing.decidedAt : when) : null,
          },
        }),
        db.lead.update({ where: { id: m.leadId }, data: { status: m.to } }),
        ...(m.from !== m.to
          ? [db.activity.create({ data: { leadId: m.leadId, userId: user.id, type: "STATUS", note: `GroMo report: ${m.card} ${m.from} → ${m.to}` } })]
          : []),
      ]);
      if (m.from !== m.to) changed++;
    }
    await audit(user.id, "sale.report_import", "sale", undefined, { rows: parsed.length, matched: matched.length, changed, unmatched: unmatched.length });
    revalidatePath("/sales");
    revalidatePath("/earnings");
    revalidatePath("/leaderboard");
    revalidatePath("/dashboard");
    return { matched: matched.length, changed, unmatched: unmatched.length };
  });
}
