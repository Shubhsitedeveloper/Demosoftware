"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";

const schema = z.object({
  userId: z.string().min(1).max(64),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Invalid month"),
  amount: z.number().int("Enter the amount in whole rupees").min(1, "Amount must be greater than 0").max(10_000_000),
  note: z.string().trim().max(200).optional(),
});

export async function markPaid(input: z.infer<typeof schema>) {
  return run(async () => {
    const user = await actionUser(["ADMIN"]);
    const data = schema.parse(input);
    const agent = await db.user.findUnique({ where: { id: data.userId }, select: { id: true, name: true } });
    if (!agent) throw new Error("Agent not found");
    const p = await db.payout.create({
      data: { userId: agent.id, month: data.month, amount: data.amount, note: data.note || null, paidById: user.id },
    });
    await audit(user.id, "payout.create", "payout", p.id, { agent: agent.id, month: data.month, amount: data.amount });
    revalidatePath("/earnings");
    return { id: p.id };
  }, "Payment recorded");
}
