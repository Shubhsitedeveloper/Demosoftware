/**
 * Column auto-detection for uploaded GroMo reports. Pure, so it can be tested.
 * Headers are split into words first ("ApplicationStatus", "application_status"
 * → "application status") and matched on whole words, so "Application Status"
 * is never mistaken for an application reference.
 */
export const REPORT_FIELDS = ["reference", "phone", "status", "payout", "product", "date"] as const;
export type ReportField = (typeof REPORT_FIELDS)[number];

export function headerWords(h: string): string {
  return h
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Checked in this order; each header is used once. Status goes first so that
// "Application Status" / "Card Status" are taken before reference / product.
const RULES: [ReportField, RegExp[]][] = [
  ["status", [/\bstatus\b/, /\bstage\b/, /\bresult\b/, /\bdisposition\b/]],
  ["phone", [/\b(mobile|phone|msisdn)\b/, /\bcontact (no|number)\b/, /\bcustomer (no|number)\b/]],
  // a "Payout Date" column is a date, not an amount
  ["payout", [/^(?!.*\bdate\b).*\b(payout|earning|earnings|commission|incentive)\b/, /^(?!.*\bdate\b).*\bamount\b/]],
  ["date", [/\b(approved|approval|decision|decided|disbursed|issued|payout|status)( updated?)? (date|at|on)\b/, /\b(updated|modified|last update)( date| at| on)?\b/, /\bdate\b/, /\b(created) (at|on)\b/]],
  ["reference", [/\b(reference|ref)\b/, /\b(application|app|lead|order|txn|transaction|tracking|gromo) (id|no|number|code)\b/, /^id$/]],
  ["product", [/\b(product|card|offer|scheme)\b/]],
];

export function detectReportColumns(headers: string[]): Record<ReportField, string> {
  const out = { reference: "", phone: "", status: "", payout: "", product: "", date: "" } as Record<ReportField, string>;
  const used = new Set<string>();
  for (const [field, patterns] of RULES) {
    // earlier patterns are more specific, so try them across all headers first
    outer: for (const p of patterns) {
      for (const h of headers) {
        if (used.has(h)) continue;
        if (p.test(headerWords(h))) {
          out[field] = h;
          used.add(h);
          break outer;
        }
      }
    }
  }
  return out;
}

/** Key used to remember the admin's choice for an unknown status text. */
export const statusKey = (raw: string) => raw.toLowerCase().replace(/\s+/g, " ").trim();
