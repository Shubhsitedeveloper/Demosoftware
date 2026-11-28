import type { SaleStatus } from "./constants";
import { statusKey } from "./report-columns";

/**
 * Pure parsers for GroMo report cells. Deliberately strict: money depends on
 * them, so anything we do not recognise returns null and is shown to the admin
 * instead of being guessed.
 */

const norm = (raw: string) => raw.toLowerCase().replace(/[_\-/]+/g, " ").replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();

// Order matters: negatives are checked before positives ("unsuccessful", "kyc incomplete", "not approved").
const REJECTED = /\b(reject(ed|ion)?|declin(e|ed)|fail(ed|ure)?|cancel(l?ed)?|ineligible|not eligible|not approved|disapproved|unsuccessful|denied|dropped|expired|closed lost)\b/;
const PENDING = /\b(incomplete|pending|in progress|inprogress|processing|under review|in review|awaiting|initiated|applied|submitted|kyc|verification|verifying|login done|logged in|on hold|hold)\b/;
// "Completed" / "Successful" on their own usually mean the form was finished, not that the bank approved:
// they are left for the admin to map once.
const APPROVED = /\b(approved|approval done|disbursed|issued|card issued|card dispatched|dispatched|activated|card sent|payout done|paid|converted)\b/;
const NEGATOR = /\b(not|non|no|never|pre|without|yet|un|to be|awaited)\b/;
const LINK = /\b(link sent|link shared|clicked|opened|lead created|new lead)\b/;

export function parseGromoStatus(raw: string | null | undefined): SaleStatus | null {
  const s = norm(String(raw ?? ""));
  if (!s) return null;
  if (REJECTED.test(s)) return "REJECTED";
  // "Not successful", "Card not issued", "Pre approved", "Yet to apply": a negated or
  // conditional status is never guessed. The admin decides what it means.
  if (NEGATOR.test(s)) return null;
  if (PENDING.test(s)) return "APPLIED";
  if (APPROVED.test(s)) return "APPROVED";
  if (LINK.test(s)) return "LINK_SENT";
  return null;
}

/**
 * "Rs. 2,500.00" → 2500, "₹1,250" → 1250, "2500/-" → 2500, "" → null.
 * The whole cell must be one amount: "INR 2 500", "2.500" or a date in the wrong
 * column return null instead of a guess.
 */
export function parseAmount(raw: string | null | undefined): number | null {
  const text = String(raw ?? "").trim();
  const m = text.match(/^(?:rs\.?|inr|₹)?\s*(\d{1,3}(?:,\d{2,3})+|\d+)(\.\d{1,2})?\s*(?:\/-|rs\.?|inr|₹)?$/i);
  if (!m) return null; // includes negatives and brackets: a recovery is not a payout
  const n = Math.round(Number(m[1].replace(/,/g, "") + (m[2] ?? "")));
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? n : null;
}

/** One spelling for GroMo references everywhere: trimmed, upper case, no spaces. */
export function normRef(raw: string | null | undefined): string {
  return String(raw ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * Report dates are calendar days in India. Returns noon IST of that day, or null
 * when the cell cannot be read with certainty (never "today" as a silent fallback).
 */
export function parseReportDate(raw: string | null | undefined, now = new Date()): Date | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  let y: number, mo: number, d: number;
  const iso = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:\D|$)/);
  const dmy = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:\D|$)/);
  const mon = text.match(/^(\d{1,2})[-\s]([a-z]{3})[a-z]*[-\s,]+(\d{2}|\d{4})(?:\D|$)/i);
  if (iso) [y, mo, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dmy) {
    [d, mo, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
    if (mo > 12 && d <= 12) [d, mo] = [mo, d]; // month/day/year export
  } else if (mon) {
    const idx = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(mon[2].toLowerCase());
    if (idx < 0) return null;
    [d, mo, y] = [Number(mon[1]), idx + 1, Number(mon[3])];
  } else return null;
  if (y < 100) y += 2000;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2015) return null;
  const out = new Date(Date.UTC(y, mo - 1, d, 6, 30)); // 12:00 IST
  if (out.getUTCDate() !== d) return null; // 31 Feb etc.
  return out.getTime() > now.getTime() + 86400000 ? null : out;
}

const RANK: Record<SaleStatus, number> = { LINK_SENT: 0, APPLIED: 1, REJECTED: 2, APPROVED: 2 };
export const isDecided = (s: string) => s === "APPROVED" || s === "REJECTED";
/** True when moving from → to would undo progress (e.g. Approved → Applied). */
export function isDowngrade(from: SaleStatus, to: SaleStatus): boolean {
  if (from === to) return false;
  if (isDecided(from)) return true; // any change away from a decision is a reversal
  return RANK[to] < RANK[from];
}

// ---- card name matching ------------------------------------------------------

const tokens = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((t) => t.length > 1 && !["card", "credit", "bank", "the"].includes(t));

/** How many words of the report's card name appear in a CRM card's bank + name (0 = no idea). */
export function productScore(reportName: string, p: { name: string; bank: string }): number {
  if (!reportName) return 0;
  const want = tokens(reportName);
  const have = new Set(tokens(`${p.bank} ${p.name}`));
  return want.filter((t) => have.has(t)).length;
}

/** The one card the report name clearly points to, or null when it is a tie or no match. */
export function bestProduct<P extends { name: string; bank: string }>(reportName: string, products: P[]): P | null {
  const scored = products.map((p) => ({ p, n: productScore(reportName, p) })).sort((a, b) => b.n - a.n);
  return scored[0] && scored[0].n > 0 && scored[0].n > (scored[1]?.n ?? 0) ? scored[0].p : null;
}

/** A sale the report row may point to (only what matching needs). */
export type MatchCandidate = { reference: string | null; product: { name: string; bank: string } };
export type PickResult<T> = { sale: T } | { ambiguous: number } | null;

/**
 * Which of the candidate sales (same customer by mobile, or same last 4 digits) a
 * report row points to when its reference did not match any sale.
 *
 * - A row with its own reference only takes a sale that has NO reference yet: a sale
 *   carrying a different reference is a different application, never this one.
 * - A row that names a card only takes a sale for that card (some word in common).
 * - `requireCard` (masked mobile): without a card name nothing is matched at all.
 * - Several left: the one the card name clearly points to, else "ambiguous".
 */
export function pickSaleFor<T extends MatchCandidate>(
  row: { reference: string; product: string },
  candidates: T[],
  opts: { requireCard?: boolean } = {},
): PickResult<T> {
  const named = !!row.product.trim();
  if (opts.requireCard && !named) return null;
  const scored = candidates
    .filter((s) => !row.reference.trim() || !s.reference)
    .map((s) => ({ s, n: named ? productScore(row.product, s.product) : 0 }))
    .filter((x) => !named || x.n > 0)
    .sort((a, b) => b.n - a.n);
  if (!scored.length) return null;
  if (scored.length === 1) return { sale: scored[0].s };
  if (scored[0].n > 0 && scored[0].n > scored[1].n) return { sale: scored[0].s };
  return { ambiguous: scored.length };
}

/**
 * A mobile number an admin typed for a new customer must agree with the report row:
 * the same number when the row has it in full, the same last 4 digits when masked.
 */
export function typedPhoneMatchesRow(typed: string, row: { phone: string | null; hint: string | null }): boolean {
  if (row.phone) return typed === row.phone;
  if (row.hint) return typed.slice(-4) === row.hint;
  return true;
}

// ---- status as the admin decided it -------------------------------------------

/**
 * Status of a report row: the strict parser first, then the admin's own mapping.
 * "unknown" = the admin still has to say what it means; "skip" = they chose to ignore it.
 */
export function resolveStatus(raw: string, statusMap: Record<string, SaleStatus | "SKIP">): SaleStatus | "unknown" | "skip" | "empty" {
  const parsed = parseGromoStatus(raw);
  if (parsed) return parsed;
  if (!raw.trim()) return "empty";
  const choice = statusMap[statusKey(raw)];
  if (!choice) return "unknown";
  return choice === "SKIP" ? "skip" : choice;
}

/** Last 4 digits of a masked mobile cell such as "XXXXXX1234" or "98XXXXX234" (null when not readable). */
export function maskedPhoneHint(raw: string): string | null {
  const t = raw.trim();
  if (!/\d{4}$/.test(t) || !/^[+\d\sXx*•-]+$/.test(t)) return null;
  return t.slice(-4);
}

// ---- report totals vs CRM totals ----------------------------------------------

export type Bucket = "approved" | "pending" | "rejected";
export type Totals = Record<Bucket, { count: number; payout: number }>;

export const bucketOf = (s: string): Bucket => (s === "APPROVED" ? "approved" : s === "REJECTED" ? "rejected" : "pending");

export function emptyTotals(): Totals {
  return { approved: { count: 0, payout: 0 }, pending: { count: 0, payout: 0 }, rejected: { count: 0, payout: 0 } };
}

/** Adds one sale or report row. Payout only counts for approvals: a pending or rejected row earns nothing yet. */
export function addToTotals(t: Totals, status: string, payout: number | null | undefined): Totals {
  const b = bucketOf(status);
  t[b].count++;
  if (b === "approved") t[b].payout += Math.max(0, payout ?? 0);
  return t;
}

/** Report minus CRM, per bucket (positive = the report has more). */
export function totalsGap(report: Totals, crm: Totals): Totals {
  const out = emptyTotals();
  for (const b of ["approved", "pending", "rejected"] as const) {
    out[b] = { count: report[b].count - crm[b].count, payout: report[b].payout - crm[b].payout };
  }
  return out;
}
