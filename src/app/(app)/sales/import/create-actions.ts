"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { normalizePhone } from "@/lib/phone";
import { createLead, phoneHash, rescoreLead } from "@/lib/leads";
import { SALE_STATUS_LABEL, type SaleStatus } from "@/lib/constants";
import { bestProduct, maskedPhoneHint, normRef, parseAmount, parseReportDate, productScore, resolveStatus, typedPhoneMatchesRow } from "@/lib/gromo-report";
import { nextSaleState, shareFor } from "@/lib/sales-core";
import { isApplicationClash, moveOpenSales, salesByReference, syncLeadStatus, unreferencedSale } from "@/lib/sales";
import { optionsSchema, rowSchema, type ReportOptions, type ReportRow } from "./schema";

/**
 * "Create sale from this row": a report row that GroMo paid (or rejected) but that
 * has no sale in the CRM. The admin picks the agent, the card and the customer;
 * applying the same row again finds the sale it created instead of adding a second one.
 */

type Parsed = {
  to: SaleStatus;
  /** GroMo payout in the report (approvals only); null = not given, the card commission is used. */
  explicit: number | null;
  reference: string;
  date: Date | null;
  phone: string | null;
  hint: string | null;
  /** Card name in the report ("" when none). */
  product: string;
};

function parseRow(row: ReportRow, options: ReportOptions): Parsed {
  const r = rowSchema.parse(row);
  const resolved = resolveStatus(r.status, optionsSchema.parse(options).statusMap);
  if (resolved === "empty" || resolved === "unknown" || resolved === "skip") throw new Error("This row's status is not recognised. Choose what it means and preview again.");
  const paid = parseAmount(r.payout);
  if (resolved === "APPROVED" && r.payout.trim() && paid == null) throw new Error("This row's payout could not be read as an amount.");
  const phone = normalizePhone(r.phone);
  const reference = normRef(r.reference);
  const hint = phone ? phone.slice(-4) : maskedPhoneHint(r.phone);
  if (!reference && !phone && !hint) throw new Error("This row has no reference or mobile number, so it cannot be matched later.");
  // A masked mobile alone is matched later by its last 4 digits plus the card name.
  if (!reference && !phone && !r.product) throw new Error("This row has only the last 4 digits and no card name or reference, so it could never be matched again.");
  return {
    to: resolved,
    explicit: resolved === "APPROVED" && paid != null && paid > 0 ? paid : null,
    reference: reference.slice(0, 80),
    date: parseReportDate(r.date),
    phone,
    hint,
    product: r.product,
  };
}

/** A sale already holding this reference (any spelling), if there is one. */
async function saleWithReference(reference: string, tx: Prisma.TransactionClient | typeof db = db) {
  if (!reference) return null;
  return (await salesByReference([reference], tx))[0] ?? null;
}

/**
 * `cards`: products the customer has a live sale for that has no reference yet. A report row is that
 * application (add the reference to it in Sales), so no second sale can be created for them. A card whose
 * earlier sales all carry another reference, or were rejected, can get a new sale: a re-application.
 */
type LeadChoice = { id: string; name: string; phoneLast4: string; agentId: string | null; agent: string | null; exact: boolean; cards: string[] };
const leadSelect = {
  id: true, name: true, phoneLast4: true, assignedTo: { select: { id: true, name: true } }, sales: { where: { applicationKey: "" }, select: { productId: true } },
} as const;
type LeadRow = { id: string; name: string; phoneLast4: string; assignedTo: { id: string; name: string } | null; sales: { productId: string }[] };
const toChoice = (exact: boolean) => (l: LeadRow): LeadChoice => ({
  id: l.id, name: l.name, phoneLast4: l.phoneLast4, agentId: l.assignedTo?.id ?? null, agent: l.assignedTo?.name ?? null, exact, cards: l.sales.map((s) => s.productId),
});

export type CreateChoices = {
  status: SaleStatus;
  payout: number | null;
  reference: string;
  /** The row's reference is already on a sale: nothing to create. */
  existingSaleId: string | null;
  agents: { id: string; name: string; direct: boolean }[];
  products: { id: string; label: string; commission: number }[];
  /** Best guess from the card name in the row. */
  productId: string | null;
  /** Customers this row may belong to (exact mobile match, or the last 4 digits of a masked number). */
  leads: LeadChoice[];
  /** A new customer can be added from the dialog (always, unless the row's full number is already a customer). */
  canCreateLead: boolean;
  /** The row's full mobile number, shown masked; the admin does not have to type it. */
  rowHasFullPhone: boolean;
  /** Last 4 digits the customer's mobile must end with (from the row), if known. */
  last4: string | null;
};

const LEAD_CHOICES = 20;

export async function saleFromRowChoices(row: ReportRow, options: ReportOptions = {}) {
  return run(async (): Promise<CreateChoices> => {
    await actionUser(["ADMIN"]);
    const p = parseRow(row, options);
    const r = rowSchema.parse(row);
    const [existing, agents, products, leads] = await Promise.all([
      saleWithReference(p.reference),
      db.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } }),
      db.product.findMany({ where: { active: true }, select: { id: true, name: true, bank: true, commission: true }, orderBy: [{ bank: "asc" }, { name: "asc" }] }),
      p.phone
        ? db.lead.findMany({ where: { phoneHash: phoneHash(p.phone) }, select: leadSelect })
        : p.hint
          ? db.lead.findMany({ where: { phoneLast4: p.hint }, select: leadSelect, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: LEAD_CHOICES })
          : Promise.resolve([]),
    ]);
    return {
      status: p.to,
      payout: p.explicit,
      reference: p.reference,
      existingSaleId: existing?.id ?? null,
      agents: agents.map((a) => ({ id: a.id, name: a.role === "ADMIN" ? `${a.name} (agency direct)` : a.name, direct: a.role === "ADMIN" })),
      products: products.map((x) => ({ id: x.id, label: `${x.bank} ${x.name}`, commission: x.commission })),
      productId: bestProduct(r.product, products)?.id ?? null,
      leads: leads.map(toChoice(!!p.phone)),
      canCreateLead: !(p.phone && leads.length > 0),
      rowHasFullPhone: !!p.phone,
      last4: p.hint,
    };
  });
}

const searchSchema = z.string().trim().max(60);

/**
 * Find the customer for a report row by name or by the last 4 digits. When the row
 * shows (part of) the mobile number, only customers whose number fits it are offered.
 */
export async function searchCustomersForRow(row: ReportRow, options: ReportOptions, query: string) {
  return run(async (): Promise<LeadChoice[]> => {
    await actionUser(["ADMIN"]);
    const p = parseRow(row, options);
    const q = searchSchema.parse(query);
    if (p.phone) return (await db.lead.findMany({ where: { phoneHash: phoneHash(p.phone) }, select: leadSelect })).map(toChoice(true));
    const digits = q.replace(/\D/g, "");
    const byText: Prisma.LeadWhereInput[] = [];
    if (/[a-z]/i.test(q) && q.length >= 2) byText.push({ name: { contains: q, mode: "insensitive" } });
    if (digits.length >= 4 && !/[a-z]/i.test(q)) byText.push({ phoneLast4: digits.slice(-4) });
    if (!byText.length) return [];
    const leads = await db.lead.findMany({
      where: { AND: [{ OR: byText }, ...(p.hint ? [{ phoneLast4: p.hint }] : [])] },
      select: leadSelect,
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: LEAD_CHOICES,
    });
    return leads.map(toChoice(false));
  });
}

const createSchema = z.object({
  agentId: z.string().min(1, "Choose the agent").max(64),
  productId: z.string().min(1, "Choose the card").max(64),
  /** Empty = a new customer (from the row's mobile number, or the one typed below). */
  leadId: z.string().max(64).optional(),
  /** New customer: name and full mobile number typed by the admin (the row's own number wins when it has one). */
  newLead: z.object({ name: z.string().trim().max(120).optional(), phone: z.string().trim().max(20).optional() }).optional(),
  /** The customer belongs to another agent: hand it (and its open applications) to the agent who made the sale. */
  assignLead: z.boolean().optional(),
});

export type CreateResult = { saleId: string; duplicate: boolean; leadCreated: boolean; leadAssigned: boolean };

export async function createSaleFromRow(row: ReportRow, options: ReportOptions, input: z.input<typeof createSchema>) {
  return run(async (): Promise<CreateResult> => {
    const user = await actionUser(["ADMIN"]);
    const p = parseRow(row, options);
    const data = createSchema.parse(input);

    // Applied twice (double click, second tab, same file next month): the first sale stands.
    const already = await saleWithReference(p.reference);
    if (already) return { saleId: already.id, duplicate: true, leadCreated: false, leadAssigned: false };

    const [agent, product] = await Promise.all([
      db.user.findFirst({ where: { id: data.agentId, active: true }, select: { id: true, name: true, role: true, payoutShare: true } }),
      db.product.findFirst({ where: { id: data.productId, active: true }, select: { id: true, name: true, bank: true, commission: true } }),
    ]);
    if (!agent) throw new Error("Agent not found or inactive");
    if (!product) throw new Error("Card not found or no longer active");
    // Without a reference or full number the next report finds this sale by last 4 digits + card name only.
    if (!p.reference && !p.phone && productScore(p.product, product) === 0) {
      throw new Error("This row has no reference, so the card must be the one named in the report. Otherwise the next report cannot find this sale.");
    }

    // ---- the customer --------------------------------------------------------
    let leadId: string;
    let leadCreated = false;
    if (data.leadId) {
      const lead = await db.lead.findUnique({ where: { id: data.leadId }, select: { id: true, phoneHash: true, phoneLast4: true } });
      if (!lead) throw new Error("Customer not found");
      // The row's own mobile number decides who the customer is; the admin cannot attach it to someone else.
      if (p.phone ? lead.phoneHash !== phoneHash(p.phone) : p.hint ? lead.phoneLast4 !== p.hint : false) {
        throw new Error("This customer's mobile number does not match the report row.");
      }
      leadId = lead.id;
    } else {
      // The row's own full number, else the number the admin typed (which must fit the row).
      const typed = normalizePhone(data.newLead?.phone);
      if (!p.phone && data.newLead?.phone && !typed) throw new Error("Enter the customer's full 10-digit mobile number.");
      if (p.phone && typed && typed !== p.phone) throw new Error("This mobile number is not the one in the report row.");
      const phone = p.phone ?? typed;
      if (!phone) throw new Error("Choose the customer, or enter the new customer's full mobile number.");
      if (!typedPhoneMatchesRow(phone, p)) throw new Error(`This mobile number does not end in ${p.hint}, the last 4 digits in the report row.`);
      const found = await leadByPhone(phone);
      if (found) leadId = found;
      else {
        const name = data.newLead?.name?.trim() || `GroMo customer ${phone.slice(-4)}`;
        let created: Awaited<ReturnType<typeof createLead>>;
        try {
          created = await createLead({ name, phone, source: "GroMo report", assignedToId: agent.role === "ADMIN" ? null : agent.id }, user, false);
        } catch (e) {
          // Two tabs creating the same customer at the same moment: the second one uses the first one's lead.
          if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
          const first = await leadByPhone(phone);
          if (!first) throw new Error("Another change was being saved at the same time. Please try again.");
          created = { ok: false, reason: "duplicate", existingId: first };
        }
        if (!created.ok) {
          if (created.reason === "suppressed") throw new Error("This number is on the Do-Not-Call list, so no lead can be created for it. Record the sale on an existing customer.");
          if (created.reason === "invalid_phone") throw new Error("Enter the customer's full 10-digit mobile number.");
          if (created.reason !== "duplicate" || !created.existingId) throw new Error("Could not create the customer from this row.");
          leadId = created.existingId; // created a moment ago by a second click
        } else {
          leadId = created.id;
          leadCreated = true;
        }
      }
    }

    // ---- who owns the customer ----------------------------------------------
    // The paid agent must be able to open the customer. The admin chooses in the dialog whether
    // the customer moves to them; the open applications follow the lead, as on every reassignment.
    const owner = (await db.lead.findUnique({ where: { id: leadId }, select: { assignedToId: true } }))?.assignedToId ?? null;
    const reassign = !leadCreated && agent.role !== "ADMIN" && owner !== agent.id && !!data.assignLead;

    // ---- the sale ------------------------------------------------------------
    const now = new Date();
    const next = nextSaleState({ status: "LINK_SENT", earning: 0, appliedAt: null, decidedAt: null }, p.to, {
      commission: product.commission,
      sharePercent: shareFor(agent),
      earning: p.explicit,
      date: p.date,
      now,
    });
    let saleId: string;
    try {
      saleId = await db.$transaction(
        async (tx) => {
          if (await saleWithReference(p.reference, tx)) throw new Duplicate();
          // Applications are keyed by reference: another sale for this card under a different reference (an
          // earlier application) does not stop this one. The live sale WITHOUT a reference does: the row is that
          // application (or, without a reference, the same row applied again).
          const same = await unreferencedSale(leadId, product.id, tx);
          if (same) {
            if (!p.reference) throw new Duplicate();
            throw new Error("This customer already has a sale for this card without a reference. Add the reference to it in Sales and import the report again.");
          }
          const sale = await tx.sale.create({
            data: {
              leadId,
              productId: product.id,
              userId: agent.id,
              status: next.status,
              earning: next.earning,
              agentPayout: next.agentPayout,
              appliedAt: next.appliedAt,
              decidedAt: next.decidedAt,
              sentAt: p.date ?? now,
              reference: p.reference || null,
              source: "REPORT",
            },
            select: { id: true },
          });
          await tx.activity.create({
            data: { leadId, userId: user.id, type: "STATUS", note: `GroMo report: ${product.bank} ${product.name} recorded as ${SALE_STATUS_LABEL[next.status]}` },
          });
          if (reassign) {
            await tx.lead.update({ where: { id: leadId }, data: { assignedToId: agent.id } });
            await moveOpenSales([leadId], agent.id, tx);
          }
          await syncLeadStatus(leadId, tx);
          return sale.id;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (e) {
      // A second click racing the first one loses and simply returns the first sale.
      const race = e instanceof Duplicate || isApplicationClash(e) || (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === "P2002" || e.code === "P2034"));
      if (!race) throw e;
      const first = p.reference ? await saleWithReference(p.reference) : await unreferencedSale(leadId, product.id);
      if (!first) throw new Error("Another change was being saved at the same time. Please try again.");
      return { saleId: first.id, duplicate: true, leadCreated, leadAssigned: false };
    }

    await Promise.all([
      rescoreLead(leadId),
      audit(user.id, "sale.report_create", "sale", saleId, {
        leadId,
        status: next.status,
        earning: next.earning,
        agentId: agent.id,
        ...(p.reference ? { reference: p.reference } : {}),
        ...(leadCreated ? { leadCreated: true } : {}),
        ...(reassign ? { leadAssignedFrom: owner, leadAssignedTo: agent.id } : {}),
      }),
    ]);
    for (const path of ["/sales", "/earnings", "/leaderboard", "/dashboard", "/leads"]) revalidatePath(path);
    return { saleId, duplicate: false, leadCreated, leadAssigned: reassign };
  });
}

async function leadByPhone(phone: string): Promise<string | null> {
  return (await db.lead.findUnique({ where: { phoneHash: phoneHash(phone) }, select: { id: true } }))?.id ?? null;
}

class Duplicate extends Error {}
