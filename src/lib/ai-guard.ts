import "server-only";
import { spendQuota } from "./quota";
import type { CurrentUser } from "./auth";

/** 30 AI calls per user per 5 minutes (counted in the database, so it holds across servers). */
export async function aiGuard(user: CurrentUser) {
  const r = await spendQuota(`ai:${user.id}`, 1, 30, 5 * 60_000);
  if (!r.ok) throw new Error(`AI limit reached. Try again in ${r.retryAfter} seconds.`);
}
