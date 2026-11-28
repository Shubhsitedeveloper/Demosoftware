"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { createLead } from "@/lib/leads";
import { canAccessLead } from "@/lib/access";
import { audit } from "@/lib/audit";
import { EMPLOYMENT, LEAD_SOURCES } from "@/lib/constants";
import { canAssignTo } from "../_list/queries";

const optInt = (min: number, max: number, msg: string) =>
  z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int(msg).min(min, msg).max(max, msg).nullable());

const schema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(120),
  phone: z.string().trim().min(10, "Enter a valid mobile number").max(20),
  city: z.string().trim().max(60).optional().default(""),
  monthlyIncome: optInt(0, 10_000_000, "Enter a valid income"),
  employment: z.preprocess((v) => (v === "" ? null : v), z.enum(EMPLOYMENT).nullable()),
  cibil: optInt(300, 900, "CIBIL must be between 300 and 900"),
  age: optInt(18, 100, "Age must be between 18 and 100"),
  existingCards: optInt(0, 30, "Enter a valid number of cards"),
  source: z.enum(LEAD_SOURCES).default("Manual"),
  consent: z.literal(true, { error: "Customer consent is required" }),
  assignedToId: z.string().max(40).optional().default(""),
});

export type NewLeadForm = z.input<typeof schema>;
export type CreateLeadResult =
  | { ok: true; id: string }
  | { ok: false; error: string; existingId?: string };

export async function createLeadAction(input: NewLeadForm): Promise<CreateLeadResult> {
  const res = await run(async () => {
    const user = await actionUser();
    const d = schema.parse(input);
    let assignedToId: string | null = null;
    if (user.role === "AGENT") assignedToId = user.id;
    else if (d.assignedToId) {
      if (!(await canAssignTo(user, d.assignedToId))) throw new Error("You cannot assign leads to this agent");
      assignedToId = d.assignedToId;
    }
    const r = await createLead(
      { ...d, city: d.city || null, assignedToId },
      user,
      true,
    );
    if (!r.ok) {
      if (r.reason === "invalid_phone") return { ok: false as const, error: "Invalid mobile number (10 digits, starting with 6-9)" };
      const visible = r.existingId ? await canAccessLead(user, r.existingId) : false;
      await audit(user.id, "lead.duplicate_blocked", "lead", r.existingId);
      return {
        ok: false as const,
        error: visible ? "This number is already in your leads" : "This number is already assigned to another agent",
        existingId: visible ? r.existingId : undefined,
      };
    }
    await audit(user.id, "lead.create", "lead", r.id, { source: d.source });
    revalidatePath("/leads");
    return { ok: true as const, id: r.id };
  });
  if (!res.ok) return { ok: false, error: res.error };
  return res.data;
}
