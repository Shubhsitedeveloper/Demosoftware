"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createSession, destroySession, getCurrentUser, verifyLogin } from "@/lib/auth";
import { audit } from "@/lib/audit";

const schema = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200), next: z.string().optional() });

export type LoginState = { error?: string } | undefined;

export async function loginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Enter your email and password" };
  const res = await verifyLogin(parsed.data.email, parsed.data.password);
  if ("error" in res) {
    await audit(null, "login.failed", "user", undefined, { email: parsed.data.email.toLowerCase().slice(0, 120), throttled: /Too many/.test(res.error) });
    return { error: res.error };
  }
  await createSession(res.userId);
  await audit(res.userId, "login.success", "user", res.userId);
  const next = parsed.data.next;
  // Only same-origin relative paths: block "//host", "/\\host" and control chars (browsers treat "\\" as "/").
  redirect(next && /^\/(?![/\\])/.test(next) && !/[\\\x00-\x1f]/.test(next) ? next : "/dashboard");
}

export async function logoutAction() {
  const user = await getCurrentUser();
  await destroySession();
  if (user) await audit(user.id, "logout", "user", user.id);
  redirect("/login");
}
