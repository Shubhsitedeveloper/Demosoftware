"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { saleScope } from "@/lib/access";
import { audit } from "@/lib/audit";
import { SALE_STATUSES, SALE_STATUS_LABEL, type SaleStatus } from "@/lib/constants";
import { rescoreLead } from "@/lib/leads";
import { formatINR, monthLabel } from "@/lib/format";
import { isDecided, normRef } from "@/lib/gromo-report";
import { capEarning, clawbackAmount, nextSaleState, shareFor } from "@/lib/sales-core";
import { lastApprovedEarning, monthKeyOf, paidInMonth, shareInMonth, syncLeadStatus } from "@/lib/sales";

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
  | { done: true; status: SaleStatus; earning: number }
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
      const clash = await db.sale.findFirst({ where: { OR: [{ reference: { equals: wanted, mode: "insensitive" } }, { id: data.reference ?? "" }], NOT: { id: sale.id } }, select: { id: true } });
      if (clash) throw new Error("This reference already belongs to another sale. Check the number and try again.");
      reference = wanted;
    }

    // --- reversal of an approved sale -------------------------------------
    const reversing = from === "APPROVED" && to !== "APPROVED";
    const lowering = from === "APPROVED" && to === "APPROVED" && explicit != null && explicit < sale.earning;
    let clawback = 0;
    if ((reversing || lowering) && sale.decidedAt) {
      const month = monthKeyOf(sale.decidedAt);
      const [share, paid] = await Promise.all([shareInMonth(sale.userId, month), paidInMonth(sale.userId, month)]);
      const removed = reversing ? sale.agentPayout : sale.agentPayout - Math.round(((explicit ?? 0) * shareFor(sale.user)) / 100);
      clawback = clawbackAmount(share, paid, removed);
      if (clawback > 0) {
        const msg = `${sale.user.name} has already been paid for ${monthLabel(month)}. Changing this sale leaves ${formatINR(clawback)} overpaid, to be recovered from the agent.`;
        if (!isAdmin) throw new Error(`${msg} Only the admin can make this change.`);
        if (!data.confirmClawback) return { done: false, needsConfirm: msg };
      }
    }

    const lastEarning = to === "APPROVED" && from !== "APPROVED" && explicit == null ? await lastApprovedEarning(sale.id) : null;
    const next = nextSaleState(sale, to, {
      commission: sale.product.commission,
      sharePercent: shareFor(sale.user),
      earning: explicit,
      lastEarning,
    });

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
        ...(reference !== undefined ? { reference } : {}),
        ...(clawback > 0 ? { clawback } : {}),
      }),
    ]);
    for (const p of ["/sales", "/earnings", "/leaderboard", "/dashboard", `/leads/${sale.leadId}`]) revalidatePath(p);
    return { done: true, status: next.status, earning: next.earning };
  });
}
