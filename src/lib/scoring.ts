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
  if (inc >= 100000) { s += 20; r.push("Income ₹1L+ — premium cards ke liye eligible"); }
  else if (inc >= 50000) { s += 15; r.push("Achhi income (₹50K+)"); }
  else if (inc >= 25000) { s += 8; r.push("Entry-level cards ke liye income theek hai"); }
  else if (inc > 0) { s -= 10; r.push("Income kam hai — sirf secured/LTF cards"); }

  const c = l.cibil ?? 0;
  if (c >= 750) { s += 20; r.push("CIBIL 750+ — approval chance high"); }
  else if (c >= 700) { s += 10; r.push("CIBIL 700+ theek hai"); }
  else if (c >= 650) { s += 2; }
  else if (c > 0) { s -= 15; r.push("CIBIL 650 se kam — rejection risk"); }

  if (l.employment === "SALARIED") { s += 8; r.push("Salaried — banks prefer karte hain"); }
  else if (l.employment === "STUDENT") { s -= 10; }

  if (l.age != null && (l.age < 21 || l.age > 60)) { s -= 8; r.push("Age bank ki range ke bahar ho sakti hai"); }
  if (l.existingCards && l.existingCards >= 1 && l.existingCards <= 3) { s += 5; r.push("Pehle se card hai — credit history hai"); }

  switch (l.status) {
    case "INTERESTED": s += 15; r.push("Customer ne interest dikhaya"); break;
    case "LINK_SENT": s += 10; r.push("Link bhej diya — follow-up karein"); break;
    case "NOT_INTERESTED": s -= 30; break;
    case "REJECTED": s -= 20; break;
  }
  if (l.lastOutcome === "CALLBACK") { s += 8; r.push("Customer ne callback maanga"); }
  if (l.lastOutcome === "WRONG_NUMBER") s -= 40;
  if ((l.callAttempts ?? 0) >= 4 && l.status !== "INTERESTED") { s -= 10; r.push("4+ baar call, response nahi"); }
  if (l.source === "Referral") { s += 8; r.push("Referral lead — bharosa zyada"); }
  if (l.createdAt && Date.now() - new Date(l.createdAt).getTime() < 2 * 86400000) { s += 5; r.push("Fresh lead (48 ghante ke andar)"); }

  const score = Math.max(0, Math.min(100, Math.round(s)));
  const label: ScoreLabel = score >= 70 ? "HOT" : score >= 45 ? "WARM" : "COLD";
  return { score, label, reasons: r.slice(0, 4) };
}
