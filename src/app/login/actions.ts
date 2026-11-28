"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createSession, destroySession, getCurrentUser, verifyLogin } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { clientInfo } from "@/lib/request";
import { audit } from "@/lib/audit";

const schema = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200), next: z.string().optional() });

export type LoginState = { error?: string } | undefined;

export async function loginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Sahi email aur password daalein" };
  const { ip } = await clientInfo();
  const rl = rateLimit(`login:${ip}`, 10, 10 * 60_000);
  if (!rl.ok) return { error: `Bahut zyada koshish. ${Math.ceil(rl.retryAfter / 60)} minute baad try karein.` };

  const res = await verifyLogin(parsed.data.email, parsed.data.password);
  if ("error" in res) {
    await audit(null, "login.failed", "user", undefined, { email: parsed.data.email.toLowerCase() });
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
