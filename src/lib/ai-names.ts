import "server-only";
import { db } from "./db";

// Everyday words that can also be somebody's name in an import ("Customer") must not be looked up.
const COMMON = new Set([
  "customer", "card", "cards", "credit", "bank", "sir", "madam", "what", "which", "when", "where", "who", "why", "how", "many", "much", "did", "does", "the", "and", "for", "with",
  "this", "that", "month", "week", "today", "yesterday", "sales", "sale", "leads", "lead", "calls", "call", "links", "link", "approved", "rejected", "applied", "earning", "earnings",
  "payout", "agent", "agents", "team", "best", "top", "most", "least", "last", "days", "fee", "annual", "high", "low", "cibil", "income", "salary", "later", "already", "have", "not",
  "interested", "want", "need", "time", "busy", "fraud", "online", "documents", "limit", "offer", "reward", "rewards", "cashback", "lifetime", "free", "axis", "hdfc", "icici", "sbi", "idfc",
  "kotak", "indusind", "yes", "rbl", "baroda", "first", "small", "finance", "mera", "meri", "hai", "nahi", "kya", "aur", "abhi", "baad", "mein", "kar", "karo", "liye", "bahut", "zyada",
]);

/**
 * Customer names that a piece of free text mentions. The text's own words are looked up
 * against stored lead names, and every match is returned so `redact(text, names)` can
 * remove them before anything is sent to the AI. Works for any script (Latin, Devanagari).
 */
export async function namesMentioned(text: string): Promise<string[]> {
  const words = [...new Set((text.match(/[\p{L}\p{M}]{3,}/gu) ?? []).map((w) => w.toLowerCase()))].filter((w) => !COMMON.has(w)).slice(0, 25);
  if (!words.length) return [];
  const leads = await db.lead.findMany({
    where: { OR: words.map((w) => ({ name: { contains: w, mode: "insensitive" as const } })) },
    select: { name: true },
    take: 200,
  });
  // Only the name parts that really occur in the text, so ordinary words are left alone.
  const parts = new Set<string>();
  for (const l of leads) for (const p of l.name.toLowerCase().split(/\s+/)) if (words.includes(p)) parts.add(p);
  return [...parts];
}
