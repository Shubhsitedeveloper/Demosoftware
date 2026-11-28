import type { ScoreLabel } from "./constants";

export type ScoreInput = {
  monthlyIncome?: number | null;
  cibil?: number | null;
  employment?: string | null;
  age?: number | null;
  existingCards?: number | null;
  status?: string | null;
  callAttempts?: number | null;
  lastOutcome?: string | null;
  source?: string | null;
  createdAt?: Date | null;
};

/**
 * Transparent rule-based lead score (0-100). Used directly, and as the
 * baseline the AI explains/adjusts. Every point has a human-readable reason.
 */
export function scoreLead(l: ScoreInput): { score: number; label: ScoreLabel; reasons: string[] } {
  let s = 35;
  const r: string[] = [];
  const inc = l.monthlyIncome ?? 0;
  if (inc >= 100000) { s += 20; r.push("Income ₹1L+, eligible for premium cards"); }
  else if (inc >= 50000) { s += 15; r.push("Good income (₹50K+)"); }
  else if (inc >= 25000) { s += 8; r.push("Income fits entry-level cards"); }
  else if (inc > 0) { s -= 10; r.push("Low income, only secured or lifetime-free cards"); }

  const c = l.cibil ?? 0;
  if (c >= 750) { s += 20; r.push("CIBIL 750+, high approval chance"); }
  else if (c >= 700) { s += 10; r.push("CIBIL 700+ is acceptable"); }
  else if (c >= 650) { s += 2; }
  else if (c > 0) { s -= 15; r.push("CIBIL below 650, rejection risk"); }

  if (l.employment === "SALARIED") { s += 8; r.push("Salaried, preferred by banks"); }
  else if (l.employment === "STUDENT") { s -= 10; }

  if (l.age != null && (l.age < 21 || l.age > 60)) { s -= 8; r.push("Age may be outside the bank's range"); }
  if (l.existingCards && l.existingCards >= 1 && l.existingCards <= 3) { s += 5; r.push("Already has a card, so has credit history"); }

  switch (l.status) {
    case "INTERESTED": s += 15; r.push("Customer showed interest"); break;
    case "LINK_SENT": s += 10; r.push("Link sent, follow up"); break;
    case "NOT_INTERESTED": s -= 30; break;
    case "REJECTED": s -= 20; break;
  }
  if (l.lastOutcome === "CALLBACK") { s += 8; r.push("Customer asked for a callback"); }
  if (l.lastOutcome === "WRONG_NUMBER") s -= 40;
  if ((l.callAttempts ?? 0) >= 4 && l.status !== "INTERESTED") { s -= 10; r.push("Called 4+ times with no response"); }
  if (l.source === "Referral") { s += 8; r.push("Referral lead, higher trust"); }
  if (l.createdAt && Date.now() - new Date(l.createdAt).getTime() < 2 * 86400000) { s += 5; r.push("Fresh lead (within 48 hours)"); }

  const score = Math.max(0, Math.min(100, Math.round(s)));
  const label: ScoreLabel = score >= 70 ? "HOT" : score >= 45 ? "WARM" : "COLD";
  return { score, label, reasons: r.slice(0, 4) };
}
