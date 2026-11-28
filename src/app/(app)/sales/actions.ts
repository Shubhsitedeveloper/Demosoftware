"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { actionUser, type CurrentUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { saleScope } from "@/lib/access";
import { throttleCheck, throttleHit } from "@/lib/throttle";
import { audit } from "@/lib/audit";
import { SALE_STATUSES, SALE_STATUS_LABEL, type SaleStatus } from "@/lib/constants";
import { rescoreLead } from "@/lib/leads";
import { formatINR, monthLabel } from "@/lib/format";
import { isDecided, normRef } from "@/lib/gromo-report";
import { capEarning, planSaleChange, recoveryAfter, shareFor } from "@/lib/sales-core";
import { lastApproval, monthKeyOf, paidInMonth, shareInMonth, syncLeadStatus } from "@/lib/sales";

const schema = z.object({
  saleId: z.string().min(1).max(64),
  status: z.enum(SALE_STATUSES),
  earning: z.number().int().min(0).max(1_000_000).optional(),
  reference: z
    .string()
    .trim()
    .max(80)
    .regex(/^[\w\-./#]*$/, "Reference can only contain letters, numbers and - . / #")
    .optional(),
  /** Admin only: go ahead even though the agent was already paid for this sale. */
  confirmClawback: z.boolean().optional(),
});

export type SaleUpdateResult =
  | { done: true; status: SaleStatus; earning: number; /** Set when an approval counts in an earlier month than this one. */ countedIn?: string }
  | { done: false; needsConfirm: string };

export async function updateSaleStatus(input: z.infer<typeof schema>) {
  return run(async (): Promise<SaleUpdateResult> => {
    const user = await actionUser();
    const data = schema.parse(input);
    const scope = await saleScope(user);
    const sale = await db.sale.findFirst({
      where: { AND: [{ id: data.saleId }, scope] },
      include: { product: true, user: { select: { payoutShare: true, role: true, name: true } } },
    });
    if (!sale) throw new Error("Sale not found");

    const isAdmin = user.role === "ADMIN";
    const isManager = isAdmin || user.role === "TEAM_LEADER";
    const own = sale.userId === user.id;
    const from = sale.status as SaleStatus;
    const to = data.status;
    const statusChanged = from !== to;

    // --- who may do what -------------------------------------------------
    // Approval / rejection credits or removes money, so it never comes from the person who earns it.
    if (statusChanged && (isDecided(to) || isDecided(from))) {
      if (user.role === "AGENT") throw new Error("Only a team leader or the GroMo report can approve or reject a sale");
      if (!isAdmin && own) throw new Error("You cannot approve, reject or reopen your own sale. Ask the admin or wait for the GroMo report.");
    }

    // --- earning ---------------------------------------------------------
    const mayEditEarning = isAdmin || (user.role === "TEAM_LEADER" && !own);
    let explicit: number | undefined;
    if (to === "APPROVED" && mayEditEarning && data.earning != null) {
      explicit = capEarning(data.earning, sale.product.commission, isAdmin);
      if (!isAdmin && data.earning > sale.product.commission) {
        throw new Error(`The payout cannot be more than this card's commission (${formatINR(sale.product.commission)}). Ask the admin to record a higher amount.`);
      }
    }

    // --- reference -------------------------------------------------------
    // The GroMo report matches sales by reference, so a reference can never be claimed by a second sale.
    // Agents may add the reference once (when they mark the sale applied); changing it needs a manager.
    let reference: string | undefined;
    const wanted = normRef(data.reference);
    if (wanted && wanted !== sale.reference) {
      if (!isManager && sale.reference) throw new Error("This sale already has a reference. Ask your team leader to change it.");
      reference = await checkReference(user, sale.id, wanted, data.reference ?? "", scope);
    }

    // --- money: the same rules as the GroMo report import ------------------
    const previous = to === "APPROVED" && from !== "APPROVED" && explicit == null ? await lastApproval(sale.id) : null;
    const change = planSaleChange(sale, to, {
      commission: sale.product.commission,
      sharePercent: shareFor(sale.user),
      earning: explicit,
      lastEarning: previous?.earning,
      lastApprovedAt: previous?.decidedAt,
    });
    const next = change.next;

    // --- money taken back from a month the agent may already be paid for ----
    let clawback = 0;
    const losses = change.moves.filter((m) => m.delta < 0);
    if (losses.length) {
      const owed = await Promise.all(
        losses.map(async (m) => {
          const [share, paid] = await Promise.all([shareInMonth(sale.userId, m.month), paidInMonth(sale.userId, m.month)]);
          return { month: m.month, recover: recoveryAfter(share, paid, m.delta) };
        }),
      );
      clawback = owed.reduce((n, o) => n + o.recover, 0);
      if (clawback > 0) {
        const months = owed.filter((o) => o.recover > 0).map((o) => monthLabel(o.month)).join(", ");
        const msg = `${sale.user.name} has already been paid for ${months}. Changing this sale leaves ${formatINR(clawback)} overpaid, to be recovered from the agent.`;
        if (!isAdmin) throw new Error(`${msg} Only the admin can make this change.`);
        if (!data.confirmClawback) return { done: false, needsConfirm: msg };
      }
    }

    const changed = statusChanged || next.earning !== sale.earning || reference !== undefined;
    if (!changed) return { done: true, status: to, earning: sale.earning };

    await db.$transaction(async (tx) => {
      await tx.sale.update({
        where: { id: sale.id },
        data: {
          status: next.status,
          earning: next.earning,
          agentPayout: next.agentPayout,
          appliedAt: next.appliedAt,
          decidedAt: next.decidedAt,
          ...(reference !== undefined ? { reference } : {}),
          ...(statusChanged ? { source: "MANUAL" } : {}),
        },
      });
      if (statusChanged) {
        await tx.activity.create({
          data: {
            leadId: sale.leadId,
            userId: user.id,
            type: "STATUS",
            note: `${sale.product.bank} ${sale.product.name}: ${SALE_STATUS_LABEL[from]} → ${SALE_STATUS_LABEL[to]}`,
          },
        });
      }
      await syncLeadStatus(sale.leadId, tx);
    });

    await Promise.all([
      rescoreLead(sale.leadId),
      audit(user.id, "sale.status", "sale", sale.id, {
        from,
        to,
        earning: next.earning,
        ...(sale.earning > 0 && next.earning !== sale.earning ? { previousEarning: sale.earning } : {}),
        // remembered so a later re-approval goes back to the month it was first counted in
        ...(from === "APPROVED" && sale.decidedAt && (change.reversing || change.lowering) ? { previousDecidedAt: sale.decidedAt.toISOString() } : {}),
        ...(reference !== undefined ? { reference } : {}),
        ...(clawback > 0 ? { clawback } : {}),
        ...(change.reversing || change.lowering || change.restoring ? { agentId: sale.userId, shareMoves: change.moves } : {}),
      }),
    ]);
    for (const p of ["/sales", "/earnings", "/leaderboard", "/dashboard", `/leads/${sale.leadId}`]) revalidatePath(p);
    const counted = change.restoring && next.decidedAt ? monthKeyOf(next.decidedAt) : null;
    return { done: true, status: next.status, earning: next.earning, ...(counted && counted !== monthKeyOf(new Date()) ? { countedIn: monthLabel(counted) } : {}) };
  });
}

const REF_TRIES = 10;
const REF_WINDOW = 60 * 60 * 1000;

/**
 * A reference can belong to one sale only. Only an admin or team leader is told
 * where a clashing reference lives; an agent gets one answer whether it is on
 * another of their own sales or on someone else's, and repeated clashes are
 * capped, so the form cannot be used to test which references exist.
 */
async function checkReference(
  user: CurrentUser,
  saleId: string,
  wanted: string,
  typed: string,
  scope: Prisma.SaleWhereInput,
): Promise<string> {
  const key = `sale-ref:${user.id}`;
  const agent = user.role === "AGENT";
  if (agent && !(await throttleCheck(key, REF_TRIES)).ok) throw new Error("Too many references could not be saved. Ask your team leader to add this one.");
  const clash = await db.sale.findFirst({
    where: { OR: [{ reference: { equals: wanted, mode: "insensitive" } }, { id: typed }], NOT: { id: saleId } },
    select: { id: true },
  });
  if (!clash) return wanted;
  await audit(user.id, "sale.reference_clash", "sale", saleId, { reference: wanted });
  if (agent) {
    await throttleHit(key, REF_WINDOW);
    throw new Error("This reference cannot be saved on this sale. Check the number, or ask your team leader to add it.");
  }
  if (user.role === "ADMIN") throw new Error("This reference already belongs to another sale. Check the number and try again.");
  const visible = await db.sale.findFirst({ where: { AND: [{ id: clash.id }, scope] }, select: { id: true } });
  throw new Error(visible ? "This reference already belongs to another sale in your team. Check the number and try again." : "This reference already belongs to a sale outside your team. Ask the admin to check it.");
}
