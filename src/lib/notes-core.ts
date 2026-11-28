/**
 * Rule-based reading of an agent's call note (used when AI is off).
 * Pure and deliberately conservative: it never suggests closing a lead.
 */
export type RuleNote = {
  summary: string;
  interest: "HIGH" | "MEDIUM" | "LOW" | "NONE";
  followUpAt: string | null;
  suggestedStatus: "CALLED" | "INTERESTED" | null;
  extracted: { monthlyIncome: number | null; cibil: number | null; city: string | null; employment: string | null };
};

const NEGATIVE = /\b(not\s+interested|no\s+interest|nahi+\s+chahiye|nahin\s+chahiye|mana\s+kar\s*(?:diya|di|rahe|raha)?|no\s+need|zaroorat\s+nahi+|don'?t\s+call|do\s+not\s+call)\b/i;
const POSITIVE = /\b(interested|chahiye|apply\s+kar(?:ega|egi|enge|na|unga|ungi)?|will\s+apply|wants?\s+(?:the\s+)?card|haan|ha\s+ji|ready|send\s+(?:the\s+)?link|link\s+bhej(?:o|na|do)?)\b/i;
const TOMORROW = /\b(kal|tomorrow|tmrw)\b/i;
const EVENING = /\b(shaam|sham|evening)\b/i;
const TIME = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje)\b/i;
// "40k", "40 k", "40 hazaar", "40,000", "45000" near a money word. A bare "11 kal" is a time, not income.
const INCOME_K = /\b(\d{2,3})\s?(?:k|hazaar|hazar|thousand)\b/i;
const INCOME_FULL = /\b(?:salary|income|kamai|earn(?:s|ing)?|ctc|in\s?hand)\D{0,12}(\d{1,3}(?:,\d{2,3})+|\d{5,7})\b/i;
const INCOME_LAKH = /\b(\d(?:\.\d)?)\s?(?:lakh|lac|l)\b(?:\s*(?:per\s+month|\/\s*month|monthly|pm|mahina))/i;
const CIBIL = /\bcibil\D{0,8}(\d{3})\b/i;

const IST = 330 * 60000;

/** Date at an IST wall-clock hour, `dayOffset` days after `now`'s IST date. */
function istAt(now: Date, dayOffset: number, hour: number, minute = 0): Date {
  const ist = new Date(now.getTime() + IST);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + dayOffset, hour, minute) - IST);
}

function followUpFrom(note: string, now: Date): string | null {
  const tomorrow = TOMORROW.test(note);
  const evening = EVENING.test(note);
  const t = TIME.exec(note);
  let hour: number | null = null;
  let minute = 0;
  if (t) {
    let h = Number(t[1]);
    minute = t[2] ? Number(t[2]) : 0;
    const unit = t[3].toLowerCase();
    if (h >= 1 && h <= 12 && minute < 60) {
      if (unit === "pm" && h < 12) h += 12;
      else if (unit === "am" && h === 12) h = 0;
      else if (unit === "baje" && (evening || h < 8)) h = h === 12 ? 12 : h + 12; // "4 baje" means 4 PM in a working day
      hour = h;
    }
  }
  if (!tomorrow && !evening && hour == null) return null;
  if (hour == null) hour = evening ? 18 : 11;
  let at = istAt(now, tomorrow ? 1 : 0, hour, minute);
  if (at.getTime() <= now.getTime()) at = istAt(now, 1, hour, minute);
  return at.toISOString();
}

function incomeFrom(note: string): number | null {
  const lakh = INCOME_LAKH.exec(note);
  if (lakh) return Math.round(Number(lakh[1]) * 100000);
  const full = INCOME_FULL.exec(note);
  if (full) return Number(full[1].replace(/,/g, ""));
  const k = INCOME_K.exec(note);
  if (k) return Number(k[1]) * 1000;
  return null;
}

export function ruleNote(note: string, now = new Date()): RuleNote {
  const negative = NEGATIVE.test(note);
  const positive = !negative && POSITIVE.test(note);
  const cib = CIBIL.exec(note);
  const cibil = cib ? Number(cib[1]) : null;
  const income = incomeFrom(note);
  return {
    summary: note.trim().replace(/\s+/g, " ").slice(0, 300),
    interest: negative ? "NONE" : positive ? "HIGH" : "MEDIUM",
    followUpAt: negative ? null : followUpFrom(note, now),
    // Rules never close a lead: the agent decides "Not interested" themselves.
    suggestedStatus: negative ? null : positive ? "INTERESTED" : "CALLED",
    extracted: {
      monthlyIncome: income != null && income >= 5000 && income <= 10_000_000 ? income : null,
      cibil: cibil != null && cibil >= 300 && cibil <= 900 ? cibil : null,
      city: null,
      employment: null,
    },
  };
}
