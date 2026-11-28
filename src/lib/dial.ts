import "server-only";
import type { CurrentUser } from "./auth";
import { canAccessLead } from "./access";
import { db } from "./db";
import { contactBlock, leadPhone } from "./leads";
import { spendQuota } from "./quota";
import { audit } from "./audit";

/** Number reveals (call or WhatsApp) one person may make per hour. A busy telecaller makes 40-60 dials. */
export const DIALS_PER_HOUR = 90;
/** More than this many reveals in 5 minutes is not human calling; it is flagged in the audit log. */
export const DIAL_BURST = 20;
/** Hard ceiling per person per day, so a full lead list cannot be opened number by number. */
export const DIALS_PER_DAY = 300;

export type DialResult =
  | { ok: true; url: string }
  | { ok: false; status: 403 | 404 | 429 | 500; reason: "not_found" | "dnc" | "consent" | "limit" | "unreadable"; error: string };

/**
 * The single place a customer's full number leaves the server: it is turned into a
 * tel: or wa.me link for a lead the user may access, after the do-not-call and consent
 * checks, inside a per-user hourly budget, and every reveal is written to the audit log.
 * Agents therefore do see the number on their own phone when they dial; the app limits
 * how many they can open and makes bulk harvesting visible.
 */
export async function dialTarget(user: CurrentUser, leadId: string, via: "tel" | "wa", text = ""): Promise<DialResult> {
  if (!(await canAccessLead(user, leadId))) return { ok: false, status: 404, reason: "not_found", error: "Lead not found" };
  const lead = await db.lead.findUnique({ where: { id: leadId }, select: { id: true, phoneEnc: true, dnc: true, consent: true } });
  if (!lead) return { ok: false, status: 404, reason: "not_found", error: "Lead not found" };

  const block = contactBlock(lead);
  if (block) {
    await audit(user.id, "lead.dial_blocked", "lead", leadId, { via, reason: lead.dnc ? "dnc" : "consent" });
    return { ok: false, status: 403, reason: lead.dnc ? "dnc" : "consent", error: block };
  }

  const day = await spendQuota(`dialday:${user.id}`, 1, DIALS_PER_DAY, 24 * 60 * 60_000);
  if (!day.ok) {
    await audit(user.id, "lead.dial_limit", "lead", leadId, { limit: DIALS_PER_DAY, window: "day" });
    return { ok: false, status: 429, reason: "limit", error: `Daily limit of ${DIALS_PER_DAY} calls reached. Ask your admin if you need more.` };
  }
  const [hour, burst] = await Promise.all([
    spendQuota(`dial:${user.id}`, 1, DIALS_PER_HOUR, 60 * 60_000),
    spendQuota(`dialburst:${user.id}`, 1, 100_000, 5 * 60_000),
  ]);
  if (!hour.ok) {
    await audit(user.id, "lead.dial_limit", "lead", leadId, { limit: DIALS_PER_HOUR });
    return { ok: false, status: 429, reason: "limit", error: `Hourly limit of ${DIALS_PER_HOUR} calls reached. Try again in ${Math.max(1, Math.ceil(hour.retryAfter / 60))} min.` };
  }
  // Logged once per window, when the threshold is crossed.
  if (burst.ok && burst.used === DIAL_BURST) {
    await audit(user.id, "lead.dial_burst", "user", user.id, { opened: DIAL_BURST, minutes: 5 });
  }

  let phone: string;
  try {
    phone = leadPhone(lead);
  } catch {
    return { ok: false, status: 500, reason: "unreadable", error: "This number could not be read. Ask your admin to check the encryption key." };
  }
  // The message text is never written to the audit log.
  await audit(user.id, "lead.dial", "lead", leadId, { via });
  const msg = text.slice(0, 2000);
  return { ok: true, url: via === "wa" ? `https://wa.me/91${phone}${msg ? `?text=${encodeURIComponent(msg)}` : ""}` : `tel:+91${phone}` };
}
