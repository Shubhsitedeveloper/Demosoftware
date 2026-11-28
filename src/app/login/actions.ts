"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createSession, destroySession, getSessionUser, verifyLogin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { safeNextPath } from "@/lib/session-core";
import { cancelChallenge, completeChallenge, startChallenge } from "@/lib/two-step";

const schema = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200), next: z.string().max(500).optional() });

export type LoginState = { error?: string } | undefined;

export async function loginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Enter your email and password" };
  const res = await verifyLogin(parsed.data.email, parsed.data.password);
  if ("error" in res) {
    // Only the first failure in a window and the moment a limit is reached are logged (no audit flood).
    if (res.audit) await audit(null, "login.failed", "user", undefined, { email: parsed.data.email.toLowerCase().slice(0, 120), throttled: res.throttled });
    return { error: res.error };
  }
  if (res.twoStep) {
    await startChallenge(res.userId, parsed.data.next);
    redirect("/login/verify");
  }
  await createSession(res.userId);
  await audit(res.userId, "login.success", "user", res.userId);
  redirect(safeNextPath(parsed.data.next));
}

const codeSchema = z.object({ code: z.string().trim().min(6, "Enter the 6-digit code").max(20) });

export async function verifyCodeAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = codeSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Enter the 6-digit code" };
  const res = await completeChallenge(parsed.data.code);
  if (!res.ok) {
    if (res.userId && res.audit) await audit(res.userId, "login.code_failed", "user", res.userId, { throttled: !!res.throttled });
    if (res.restart) redirect("/login?expired=1");
    return { error: res.error };
  }
  await createSession(res.userId);
  await audit(res.userId, "login.success", "user", res.userId, { twoStep: true, ...(res.usedRecoveryCode ? { recoveryCode: true, recoveryCodesLeft: res.recoveryCodesLeft } : {}) });
  // Running low on recovery codes: send them to Settings to make new ones.
  redirect(res.usedRecoveryCode && res.recoveryCodesLeft <= 2 ? "/settings#two-step" : safeNextPath(res.next));
}

export async function cancelTwoStepAction() {
  await cancelChallenge();
  redirect("/login");
}

export async function logoutAction() {
  const user = await getSessionUser();
  await destroySession();
  if (user) await audit(user.id, "logout", "user", user.id);
  redirect("/login");
}
