export type CardRule = {
  id: string;
  name: string;
  bank: string;
  joiningFee: number;
  annualFee: number;
  minIncome: number;
  minCibil: number;
  minAge: number;
  maxAge: number;
  employment: string;
  cities: string;
  ltf: boolean;
  commission: number;
  highlights: string;
};

export type Profile = {
  monthlyIncome?: number | null;
  cibil?: number | null;
  employment?: string | null;
  age?: number | null;
  city?: string | null;
};

export type CardMatch = {
  card: CardRule;
  eligible: boolean;
  fit: number; // 0-100
  reasons: string[];
  blockers: string[];
};

/** Deterministic eligibility + ranking. AI only explains/pitches on top of this. */
export function matchCards(profile: Profile, cards: CardRule[]): CardMatch[] {
  const maxCommission = Math.max(1, ...cards.map((c) => c.commission));
  const out = cards.map((card) => {
    const reasons: string[] = [];
    const blockers: string[] = [];
    const inc = profile.monthlyIncome ?? null;
    const cibil = profile.cibil ?? null;

    if (inc != null) {
      if (inc < card.minIncome) blockers.push(`Income ₹${card.minIncome.toLocaleString("en-IN")}/month chahiye`);
      else reasons.push("Income criteria match");
    }
    if (cibil != null && card.minCibil > 0) {
      if (cibil < card.minCibil) blockers.push(`CIBIL ${card.minCibil}+ chahiye`);
      else reasons.push(`CIBIL ${cibil} ≥ ${card.minCibil}`);
    }
    if (profile.age != null && (profile.age < card.minAge || profile.age > card.maxAge)) {
      blockers.push(`Age ${card.minAge}-${card.maxAge} honi chahiye`);
    }
    const emp = card.employment.split(",").map((e) => e.trim()).filter(Boolean);
    if (profile.employment && emp.length && !emp.includes(profile.employment)) {
      blockers.push("Employment type allowed nahi");
    }
    const cities = card.cities.split(",").map((c) => c.trim().toLowerCase()).filter(Boolean);
    if (profile.city && cities.length && !cities.includes("all") && !cities.includes(profile.city.trim().toLowerCase())) {
      blockers.push(`${profile.city} mein available nahi`);
    }
    if (card.ltf) reasons.push("Lifetime free — easy pitch");

    // Fit = approval likelihood (0-60) + value to agency (0-30) + easy pitch (0-10)
    let approval = 40;
    if (inc != null && card.minIncome > 0) approval += Math.max(-20, Math.min(12, ((inc - card.minIncome) / card.minIncome) * 8));
    if (cibil != null && card.minCibil > 0) approval += Math.max(-20, Math.min(8, (cibil - card.minCibil) / 6));
    approval = Math.max(0, Math.min(60, approval));
    const value = Math.min(30, (card.commission / maxCommission) * 30);
    const ease = card.ltf || card.annualFee === 0 ? 10 : card.annualFee <= 500 ? 6 : card.annualFee <= 1000 ? 3 : 0;
    let fit = approval + value + ease;
    if (blockers.length) fit = Math.min(fit, 25) - blockers.length * 5;

    return { card, eligible: blockers.length === 0, fit: Math.max(0, Math.min(100, Math.round(fit))), reasons, blockers };
  });
  return out.sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.fit - a.fit);
}
