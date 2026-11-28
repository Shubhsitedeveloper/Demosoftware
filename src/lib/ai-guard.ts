import "server-only";
import { rateLimit } from "./rate-limit";
import type { CurrentUser } from "./auth";

/** 30 AI calls per user per 5 minutes. */
export function aiGuard(user: CurrentUser) {
  const r = rateLimit(`ai:${user.id}`, 30, 5 * 60_000);
  if (!r.ok) throw new Error(`AI limit poori ho gayi. ${r.retryAfter} second baad try karein.`);
}
