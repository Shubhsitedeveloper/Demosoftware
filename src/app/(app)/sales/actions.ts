"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { saleScope } from "@/lib/access";
import { audit } from "@/lib/audit";
import { SALE_STATUSES } from "@/lib/constants";
import { rescoreLead } from "@/lib/leads";

const schema = z.object({
  saleId: z.string().min(1).max(64),
  status: z.enum(SALE_STATUSES),
  earning: z.number().int().min(0).max(1_000_000).optional(),
  reference: z.string().trim().max(80).optional(),
});

export async function updateSaleStatus(input: z.infer<typeof schema>) {
  return run(async () => {
    const user = await actionUser();
    const data = schema.parse(input);
    const scope = await saleScope(user);
    const sale = await db.sale.findFirst({
      where: { AND: [{ id: data.saleId }, scope] },
      include: { product: true, user: { select: { payoutShare: true } } },
    });
    if (!sale) throw new Error("Sale not found");

    // Agents may move a sale through LINK_SENT/APPLIED only; approval/rejection (which credits a payout)
    // comes from a manager or the GroMo report import.
    const decided = (s: string) => s === "APPROVED" || s === "REJECTED";
    if (user.role === "AGENT" && data.status !== sale.status && (decided(data.status) || decided(sale.status))) {
      throw new Error("Only a team leader or the GroMo report can approve or reject a sale");
    }
    // Nobody but Admin can set a custom earning on their own sale.
    const canEditEarning = user.role === "ADMIN" || (user.role === "TEAM_LEADER" && sale.userId !== user.id);
    let earning = sale.earning;
    if (data.status === "APPROVED") {
      earning = canEditEarning && data.earning != null ? data.earning : sale.status === "APPROVED" && sale.earning > 0 ? sale.earning : sale.product.commission;
    } else {
      earning = 0;
    }
    // GroMo report import matches sales by reference, so a reference must never be claimable by another sale.
    let reference: string | undefined;
    if (data.reference && data.reference !== sale.reference) {
      if (user.role === "AGENT" && sale.reference) throw new Error("Ask your team leader to change the reference");
      const clash = await db.sale.findFirst({ where: { OR: [{ reference: data.reference }, { id: data.reference }], NOT: { id: sale.id } }, select: { id: true } });
      if (clash) throw new Error("This reference already belongs to another sale");
      reference = data.reference;
    }
    const agentPayout = Math.round((earning * sale.user.payoutShare) / 100);
    const now = new Date();
    await db.sale.update({
      where: { id: sale.id },
      data: {
        status: data.status,
        earning,
        agentPayout,
        reference,
        appliedAt: data.status !== "LINK_SENT" ? (sale.appliedAt ?? now) : null,
        decidedAt: data.status === "APPROVED" || data.status === "REJECTED" ? (sale.status === data.status && sale.decidedAt ? sale.decidedAt : now) : null,
      },
    });
    await db.lead.update({ where: { id: sale.leadId }, data: { status: data.status } });
    await db.activity.create({
      data: { leadId: sale.leadId, userId: user.id, type: "STATUS", note: `${sale.product.bank} ${sale.product.name}: ${sale.status} → ${data.status}` },
    });
    await rescoreLead(sale.leadId);
    await audit(user.id, "sale.status", "sale", sale.id, { from: sale.status, to: data.status, earning });
    revalidatePath("/sales");
    revalidatePath("/earnings");
    revalidatePath("/leaderboard");
    revalidatePath(`/leads/${sale.leadId}`);
    return { status: data.status, earning };
  }, "Status updated");
}
