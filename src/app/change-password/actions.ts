"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { changeOwnPassword, getSessionUser, PasswordError } from "@/lib/auth";
import { audit } from "@/lib/audit";

export type ChangePasswordState = { error?: string } | undefined;

const schema = z.object({ current: z.string().max(200), next: z.string().max(200), confirm: z.string().max(200) });

/** Works while a password change is still required (unlike every other action, which refuses until then). */
export async function forcedChangePasswordAction(_prev: ChangePasswordState, form: FormData): Promise<ChangePasswordState> {
  const me = await getSessionUser();
  if (!me) redirect("/login");
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Fill in all three fields" };
  try {
    await changeOwnPassword(me.id, parsed.data);
  } catch (e) {
    if (e instanceof PasswordError && e.audit) await audit(me.id, "user.password_change_failed", "user", me.id);
    const known = e instanceof Error && !/prisma|invocation/i.test(e.message);
    if (!known) console.error("[change-password]", e);
    return { error: known ? (e as Error).message : "Something went wrong on our side. Please try again." };
  }
  await audit(me.id, "user.password_change", "user", me.id, me.mustChangePassword ? { required: true } : undefined);
  redirect("/dashboard");
}
