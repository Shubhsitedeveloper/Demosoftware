/**
 * Pure helpers for matching spreadsheet column headers to CRM fields.
 * Matching is done on whole words, never substrings, so "Agent" is not
 * mistaken for "Age" and "Contact Name" is a name, not a mobile number.
 */

export type HeaderRule = {
  key: string;
  /** Whole-header matches (after normalising). Strongest signal. */
  exact: string[];
  /** Any of these whole words present in the header. */
  words: string[];
  /** If any of these words is present, the header is NOT this field. */
  not?: string[];
};

export function normalizeHeader(h: string): string {
  // split camelCase only for single-token headers ("fullName"), so "WhatsApp Number" stays intact
  const t = h.trim();
  return (/[\s_\-.]/.test(t) ? t : t.replace(/([a-z])([A-Z])/g, "$1 $2"))
    .toLowerCase()
    .replace(/whats app/g, "whatsapp")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function score(header: string, rule: HeaderRule): number {
  const n = normalizeHeader(header);
  if (!n) return 0;
  if (rule.exact.includes(n)) return 3;
  const words = n.split(" ");
  if (rule.not?.some((w) => words.includes(w))) return 0;
  // multi-word phrases in `words` match as a phrase, single words as whole words
  const hit = rule.words.some((w) => (w.includes(" ") ? ` ${n} `.includes(` ${w} `) : words.includes(w)));
  return hit ? (words.length <= 2 ? 2 : 1) : 0;
}

/** Best header for every rule; each header is used at most once. Unmatched → "". */
export function mapHeaders<K extends string>(headers: string[], rules: (HeaderRule & { key: K })[]): Record<K, string> {
  const pairs: { key: K; header: string; s: number; order: number }[] = [];
  rules.forEach((r, order) => {
    for (const h of headers) {
      const s = score(h, r);
      if (s > 0) pairs.push({ key: r.key, header: h, s, order });
    }
  });
  pairs.sort((a, b) => b.s - a.s || a.order - b.order);
  const out = Object.fromEntries(rules.map((r) => [r.key, ""])) as Record<K, string>;
  const used = new Set<string>();
  for (const p of pairs) {
    if (out[p.key] || used.has(p.header)) continue;
    out[p.key] = p.header;
    used.add(p.header);
  }
  return out;
}

export const LEAD_HEADER_RULES = [
  { key: "name", exact: ["name", "full name", "customer name", "customer", "naam", "lead name", "contact name", "client name", "applicant name"], words: ["name", "naam", "customer", "applicant"], not: ["agent", "bank", "card", "campaign", "company", "employer", "city", "source"] },
  { key: "phone", exact: ["mobile", "phone", "mobile number", "phone number", "mobile no", "phone no", "contact number", "contact no", "contact", "whatsapp", "whatsapp number", "number", "mob", "cell"], words: ["mobile", "phone", "whatsapp", "mob", "cell", "contact number", "contact no"], not: ["name", "agent", "alternate", "office"] },
  { key: "city", exact: ["city", "location", "shahar", "district", "town"], words: ["city", "location", "shahar", "district", "town"] },
  { key: "income", exact: ["income", "monthly income", "salary", "monthly salary", "ctc", "kamai"], words: ["income", "salary", "ctc", "kamai"] },
  { key: "cibil", exact: ["cibil", "cibil score", "credit score"], words: ["cibil", "credit score"] },
  { key: "employment", exact: ["employment", "employment type", "occupation", "profession", "job", "job type", "work"], words: ["employment", "occupation", "profession", "job", "employed"], not: ["name", "company"] },
  { key: "age", exact: ["age", "umar", "customer age"], words: ["age", "umar"] },
  { key: "source", exact: ["source", "lead source", "campaign", "channel"], words: ["source", "campaign", "channel"] },
] satisfies (HeaderRule & { key: string })[];

export type LeadFieldKey = (typeof LEAD_HEADER_RULES)[number]["key"];

export function mapLeadHeaders(headers: string[]) {
  return mapHeaders(headers, LEAD_HEADER_RULES as (HeaderRule & { key: LeadFieldKey })[]);
}
