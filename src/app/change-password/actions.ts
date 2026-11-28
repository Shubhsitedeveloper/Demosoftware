"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { changeOwnPassword, getSessionUser, PasswordError } from "@/lib/auth";
import { audit } from "@/lib/audit";

export type PasswordField = "current" | "next" | "confirm";
/** `field` is the input the error is about: the form marks it invalid and moves focus to it. */
export type ChangePasswordState = { error?: string; field?: PasswordField } | undefined;

function fieldFor(e: unknown, input: { current: string; next: string; confirm: string }): PasswordField {
  if (e instanceof PasswordError) return "current";
  const msg = e instanceof Error ? e.message : "";
  if (/Fill in all/.test(msg)) return !input.current ? "current" : !input.next ? "next" : "confirm";
  if (/Too many/.test(msg)) return "current";
  if (/do not match/.test(msg)) return "confirm";
  return "next";
}

const schema = z.object({ current: z.string().max(200), next: z.string().max(200), confirm: z.string().max(200) });

/** Works while a password change is still required (unlike every other action, which refuses until then). */
export async function forcedChangePasswordAction(_prev: ChangePasswordState, form: FormData): Promise<ChangePasswordState> {
  const me = await getSessionUser();
  if (!me) redirect("/login");
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Fill in all three fields", field: "current" };
  try {
    await changeOwnPassword(me.id, parsed.data);
  } catch (e) {
    if (e instanceof PasswordError && e.audit) await audit(me.id, "user.password_change_failed", "user", me.id);
    const known = e instanceof Error && !/prisma|invocation/i.test(e.message);
    if (!known) console.error("[change-password]", e);
    return { error: known ? (e as Error).message : "Something went wrong on our side. Please try again.", field: fieldFor(e, parsed.data) };
  }
  await audit(me.id, "user.password_change", "user", me.id, me.mustChangePassword ? { required: true } : undefined);
  redirect("/dashboard");
}
