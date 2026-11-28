/** Pure rules for the calling flow. No database, no clock of their own. */
import { CLOSED_LEAD_STATUSES, MANUAL_LEAD_STATUSES } from "./constants";

export type QueueBucket = "FOLLOW_UP" | "HOT" | "NEW" | "OTHER";

export type QueueLead = {
  status: string;
  dnc: boolean;
  nextFollowUpAt: Date | null;
  lastContactAt: Date | null;
  scoreLabel: string | null;
};

export const RECENT_CONTACT_MS = 2 * 3600000;

/**
 * Which part of the power-dialer queue a lead belongs to, or null when it must
 * not be served now. Order of service: FOLLOW_UP, HOT, NEW, OTHER.
 * A lead with a follow-up scheduled for later is never served early, whatever its status.
 */
export function queueBucket(lead: QueueLead, now: Date): QueueBucket | null {
  if (lead.dnc) return null;
  if ((CLOSED_LEAD_STATUSES as string[]).includes(lead.status)) return null;
  if (lead.nextFollowUpAt) {
    return lead.nextFollowUpAt.getTime() <= now.getTime() ? "FOLLOW_UP" : null;
  }
  if (lead.lastContactAt && now.getTime() - lead.lastContactAt.getTime() < RECENT_CONTACT_MS) return null;
  if (lead.status === "NEW") return "NEW";
  if (lead.scoreLabel === "HOT" || lead.scoreLabel === "WARM") return "HOT";
  return "OTHER";
}

/** A follow-up must be in the future (one minute of grace for slow taps) and within a year. */
export function followUpProblem(at: Date, now: Date): string | null {
  if (Number.isNaN(at.getTime())) return "Pick a valid follow-up time";
  if (at.getTime() < now.getTime() - 60_000) return "Follow-up time is in the past. Pick a later time.";
  if (at.getTime() > now.getTime() + 366 * 86400000) return "Follow-up can be at most one year ahead";
  return null;
}

/** Only a real conversation settles a due follow-up. "No answer" keeps it due. */
export function clearsDueFollowUp(outcome: string | null, nextFollowUpAt: Date | null, now: Date): boolean {
  return outcome === "CONNECTED" && !!nextFollowUpAt && nextFollowUpAt.getTime() <= now.getTime();
}

/**
 * May a person change a lead from `from` to `to` by hand?
 * Link Sent / Applied / Approved / Rejected always come from the lead's applications.
 */
export function manualStatusProblem(from: string, to: string): string | null {
  if (from === to) return null;
  if (!(MANUAL_LEAD_STATUSES as string[]).includes(to)) {
    return "This status is set automatically from the customer's application. Use Send link or Mark applied instead.";
  }
  if ((MANUAL_LEAD_STATUSES as string[]).includes(from)) return null;
  if (from === "LINK_SENT" && to === "NOT_INTERESTED") return null; // customer changed their mind before applying
  return "This lead has an application in progress, so its status follows the application.";
}

/** Keep an AI score within ±range of the rule-based baseline and inside 0-100. */
export function clampScore(aiScore: number, baseline: number, range = 15): number {
  const s = Number.isFinite(aiScore) ? Math.round(aiScore) : baseline;
  return Math.max(0, Math.min(100, Math.max(baseline - range, Math.min(baseline + range, s))));
}

export function scoreLabelFor(score: number): "HOT" | "WARM" | "COLD" {
  return score >= 70 ? "HOT" : score >= 45 ? "WARM" : "COLD";
}

/** Two saves of the same call within this window are one call (double tap, Ctrl+Enter twice). */
export const DUPLICATE_CALL_WINDOW_MS = 10_000;

const UNANSWERED = ["NO_ANSWER", "BUSY", "SWITCHED_OFF"];

/**
 * When a call was not answered and the agent picked no time, the lead comes back by
 * itself instead of sitting at the top of the queue: +3 hours for the first two tries
 * (inside 10:00-19:30 IST), next morning after that, and a week later from the 6th try.
 * `attempts` is the number of attempts including this one. Returns null for other outcomes.
 */
export function autoRetryAt(outcome: string | null, attempts: number, now: Date): Date | null {
  if (!outcome || !UNANSWERED.includes(outcome)) return null;
  const IST = 330 * 60000;
  const dayStart = (t: number) => { const d = new Date(t + IST); d.setUTCHours(0, 0, 0, 0); return d.getTime() - IST; };
  const at = (base: number, addDays: number, h: number, m: number) => new Date(dayStart(base) + addDays * 86400000 + (h * 60 + m) * 60000);
  if (attempts >= 6) return at(now.getTime(), 7, 11, 0);
  if (attempts >= 3) return at(now.getTime(), 1, 10, 30);
  const t = now.getTime() + 3 * 3600000;
  const mins = (t - dayStart(t)) / 60000;
  if (dayStart(t) !== dayStart(now.getTime()) || mins > 19 * 60 + 30) return at(now.getTime(), 1, 10, 30);
  if (mins < 10 * 60) return at(t, 0, 10, 0);
  return new Date(t);
}
