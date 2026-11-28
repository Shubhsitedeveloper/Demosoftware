"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { formatINR } from "@/lib/format";
import { isRetryableConflict, ledgerBalanceOf, ledgerTransaction } from "@/lib/earnings";

const schema = z.object({
  userId: z.string().min(1).max(64),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Invalid month"),
  amount: z.number().int("Enter the amount in whole rupees").min(1, "Amount must be greater than 0").max(10_000_000),
  note: z.string().trim().max(200).optional(),
  /** Created once when the dialog opens: a double click or a retry can never pay twice. */
  requestKey: z.string().uuid("Please close this dialog and open it again"),
  /** Admin ticked "Pay more than due". */
  allowOverpay: z.boolean().optional(),
});

export async function markPaid(input: z.infer<typeof schema>) {
  return run(async () => {
    const user = await actionUser(["ADMIN"]);
    const data = schema.parse(input);

    const already = await db.payout.findUnique({ where: { requestKey: data.requestKey }, select: { id: true } });
    if (already) return { id: already.id, duplicate: true };

    const agent = await db.user.findUnique({ where: { id: data.userId }, select: { id: true, name: true, role: true } });
    if (!agent) throw new Error("Agent not found");
    if (agent.role === "ADMIN") throw new Error("Direct agency sales have no payout");

    try {
      // The ledger rule (src/lib/earnings.ts): serializable, this agent locked first, retried on a conflict.
      // A GroMo report taking this agent's money back at the same moment is waited for, never raced.
      const p = await ledgerTransaction(
        [agent.id],
        async (tx) => {
          // Checked again in here: a resend that waited for the first one to commit sees its payout and must not
          // then be judged against the balance that payout already took ("Nothing is due").
          const first = await tx.payout.findUnique({ where: { requestKey: data.requestKey }, select: { id: true } });
          if (first) return { first };
          // The same net ledger as the sheet and the dialog, read inside this serializable
          // transaction: unpaid amounts from earlier months are added, earlier overpayments deducted.
          const due = (await ledgerBalanceOf(agent.id, data.month, tx)).balance;
          if (data.amount > due && !data.allowOverpay) {
            throw new Error(
              due > 0
                ? `Only ${formatINR(due)} is due to ${agent.name}. Tick "Pay more than due" if you really want to pay ${formatINR(data.amount)}.`
                : `Nothing is due to ${agent.name} for this month. Tick "Pay more than due" to record an advance.`,
            );
          }
          const created = await tx.payout.create({
            data: { userId: agent.id, month: data.month, amount: data.amount, note: data.note || null, paidById: user.id, requestKey: data.requestKey },
          });
          return { created, due };
        },
      );
      if (p.first) return { id: p.first.id, duplicate: true };
      await audit(user.id, "payout.create", "payout", p.created.id, {
        agent: agent.id,
        month: data.month,
        amount: data.amount,
        dueBefore: p.due,
        ...(data.amount > p.due ? { overpaid: data.amount - Math.max(0, p.due) } : {}),
      });
      revalidatePath("/earnings");
      return { id: p.created.id, duplicate: false };
    } catch (e) {
      // Same request arriving twice at the same moment: the second one loses the race and is simply the first.
      if ((e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") || isRetryableConflict(e)) {
        const first = await db.payout.findUnique({ where: { requestKey: data.requestKey }, select: { id: true } });
        if (first) return { id: first.id, duplicate: true };
        throw new Error("Another payment was being saved at the same time. Please check the list and try again.");
      }
      throw e;
    }
  }, "Payment recorded");
}

const voidSchema = z.object({
  payoutId: z.string().min(1).max(64),
  reason: z.string().trim().min(3, "Write a short reason (at least 3 characters)").max(200),
});

/** Payments are never deleted. A wrong entry is voided with a reason and stays visible. */
export async function voidPayout(input: z.infer<typeof voidSchema>) {
  return run(async () => {
    const user = await actionUser(["ADMIN"]);
    const data = voidSchema.parse(input);
    const res = await db.payout.updateMany({
      where: { id: data.payoutId, voidedAt: null },
      data: { voidedAt: new Date(), voidedById: user.id, voidReason: data.reason },
    });
    if (res.count === 0) throw new Error("This payment was already voided or does not exist");
    const p = await db.payout.findUnique({ where: { id: data.payoutId }, select: { userId: true, month: true, amount: true } });
    await audit(user.id, "payout.void", "payout", data.payoutId, { agent: p?.userId, month: p?.month, amount: p?.amount, reason: data.reason });
    revalidatePath("/earnings");
    return { id: data.payoutId };
  }, "Payment voided");
}
