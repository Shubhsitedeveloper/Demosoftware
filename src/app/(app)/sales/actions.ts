"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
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
import { addedOverpayment, capEarning, correctionMoves, planSaleChange, rememberApproval, shareFor } from "@/lib/sales-core";
import { isReferenceClash, monthKeyOf, syncLeadStatus } from "@/lib/sales";
import { ledgerBalanceOf } from "@/lib/earnings";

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
    // A re-approval always goes back to the month it was first counted in, whether the payout is typed or not.
    const change = planSaleChange(sale, to, {
      commission: sale.product.commission,
      sharePercent: shareFor(sale.user),
      earning: explicit,
      lastEarning: explicit == null ? sale.previousEarning : null,
      lastApprovedAt: sale.previousDecidedAt,
    });
    const next = change.next;
    const changed = statusChanged || next.earning !== sale.earning || reference !== undefined;
    if (!changed) return { done: true, status: to, earning: sale.earning };
    const memory = rememberApproval(sale, change);
    const moves = correctionMoves(sale, change);
    const delta = change.moves.reduce((n, m) => n + m.delta, 0);

    let clawback = 0;
    try {
      clawback = await serializableRetry(() => db.$transaction(
        async (tx) => {
          // --- money taken back that the agent may already have been paid -------
          // The same net ledger (every month, carry included) as the payout sheet, read in this
          // serializable transaction: only the overpayment THIS change adds is to be recovered.
          let recover = 0;
          if (delta < 0) {
            recover = addedOverpayment((await ledgerBalanceOf(sale.userId, null, tx)).balance, delta);
            if (recover > 0) {
              const msg = `${sale.user.name} has already been paid for this sale. Changing it leaves ${formatINR(recover)} overpaid, to be recovered from the agent.`;
              if (!isAdmin) throw new Error(`${msg} Only the admin can make this change.`);
              if (!data.confirmClawback) throw new NeedsConfirm(msg);
            }
          }
          // Only if the sale is still exactly what this change was planned on (the report import may run meanwhile).
          const res = await tx.sale.updateMany({
            where: { id: sale.id, userId: sale.userId, status: sale.status, earning: sale.earning, agentPayout: sale.agentPayout, decidedAt: sale.decidedAt, reference: sale.reference },
            data: {
              status: next.status,
              earning: next.earning,
              agentPayout: next.agentPayout,
              appliedAt: next.appliedAt,
              decidedAt: next.decidedAt,
              previousEarning: memory.previousEarning,
              previousDecidedAt: memory.previousDecidedAt,
              ...(reference !== undefined ? { reference } : {}),
              ...(statusChanged ? { source: "MANUAL" } : {}),
            },
          });
          if (res.count !== 1) throw new StaleSale();
          if (moves.length) await tx.saleMoneyMove.createMany({ data: moves.map((m) => ({ saleId: sale.id, userId: sale.userId, month: m.month, delta: m.delta })) });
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
          return recover;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ));
    } catch (e) {
      if (e instanceof NeedsConfirm) return { done: false, needsConfirm: e.message };
      if (e instanceof StaleSale || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034")) {
        throw new Error("This sale was changed meanwhile (for example by a GroMo report import). Reload the page and try again.");
      }
      if (isReferenceClash(e)) throw new Error(user.role === "AGENT" ? REF_AGENT_MSG : "This reference already belongs to another sale. Check the number and try again.");
      throw e;
    }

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
        ...(moves.length ? { agentId: sale.userId, shareMoves: moves } : {}),
      }),
    ]);
    for (const p of ["/sales", "/earnings", "/leaderboard", "/dashboard", `/leads/${sale.leadId}`]) revalidatePath(p);
    const counted = change.restoring && next.decidedAt ? monthKeyOf(next.decidedAt) : null;
    return { done: true, status: next.status, earning: next.earning, ...(counted && counted !== monthKeyOf(new Date()) ? { countedIn: monthLabel(counted) } : {}) };
  });
}

/**
 * A serializable transaction that lost to a concurrent one (P2034) is run again a couple of times: the
 * guarded update then tells a real conflict (this sale changed) from a harmless one (another sale did).
 */
async function serializableRetry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries || !(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034")) throw e;
    }
  }
}

class NeedsConfirm extends Error {}
class StaleSale extends Error {}

const REF_AGENT_MSG = "This reference cannot be saved on this sale. Check the number, or ask your team leader to add it.";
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
    where: { OR: [{ referenceKey: wanted }, { id: typed }], NOT: { id: saleId } },
    select: { id: true },
  });
  if (!clash) return wanted;
  await audit(user.id, "sale.reference_clash", "sale", saleId, { reference: wanted });
  if (agent) {
    await throttleHit(key, REF_WINDOW);
    throw new Error(REF_AGENT_MSG);
  }
  if (user.role === "ADMIN") throw new Error("This reference already belongs to another sale. Check the number and try again.");
  const visible = await db.sale.findFirst({ where: { AND: [{ id: clash.id }, scope] }, select: { id: true } });
  throw new Error(visible ? "This reference already belongs to another sale in your team. Check the number and try again." : "This reference already belongs to a sale outside your team. Ask the admin to check it.");
}
