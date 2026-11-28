import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

/**
 * AI layer. PRIVACY RULE: never send phone numbers, PAN, Aadhaar, email or
 * full names to the model. Callers pass only anonymised profile fields
 * (income band, CIBIL, city, employment) and text the agent typed.
 * Free text is scrubbed with `redact()` before it leaves the server.
 */

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";

export function aiEnabled() {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

let client: Anthropic | null = null;
function getClient() {
  if (!client) client = new Anthropic({ timeout: 60_000, maxRetries: 2 });
  return client;
}

/** Remove things that look like phone numbers, PAN, Aadhaar, emails. */
export function redact(text: string): string {
  return text
    .replace(/[A-Z]{5}\d{4}[A-Z]/gi, "[PAN]")
    .replace(/\b\d{4}\s?\d{4}\s?\d{4}\b/g, "[AADHAAR]")
    .replace(/(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g, "[PHONE]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[EMAIL]")
    .slice(0, 4000);
}

const SYSTEM = `You are "Sathi", the sales assistant inside a CRM used by an Indian credit-card selling agency.
Agents sell cards through GroMo (they share a GroMo application link; GroMo and the bank handle the application).
Write the way a friendly, experienced Indian telecaller speaks. Default to natural Hinglish (Roman script Hindi mixed with English) unless asked for English or Hindi (Devanagari).
Be accurate and honest: never promise approval, never invent card features, fees or offers that are not in the data you were given, never pressure customers.
Follow RBI fair-practice norms: be transparent about fees, respect "no", and never ask for OTP, CVV or PIN.
You never see customer phone numbers or IDs; placeholders like {name} and {link} must be kept exactly as written.
Keep answers short and practical: agents read them on a phone during a live call.`;

async function structured<T extends z.ZodType>(schema: T, prompt: string, maxTokens = 2000): Promise<z.infer<T>> {
  const res = await getClient().beta.messages.parse({
    model: MODEL,
    max_tokens: maxTokens,
    system: SYSTEM,
    output_config: { effort: "low", format: betaZodOutputFormat(schema) },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages: [{ role: "user", content: prompt }],
  });
  if (res.stop_reason === "refusal") throw new Error("AI ne is request ka jawab nahi diya");
  if (!res.parsed_output) throw new Error("AI response samajh nahi aaya, dobara try karein");
  return res.parsed_output as z.infer<T>;
}

// ---------- Card pitch ----------
export const CardPitchSchema = z.object({
  bestCardId: z.string(),
  why: z.string().describe("2-3 short sentences on why this card fits the customer"),
  pitch: z.string().describe("A 20-second opening line the agent can say on the call"),
  backupCardId: z.string().nullable(),
  caution: z.string().nullable().describe("Any approval risk the agent should know, or null"),
});
export type CardPitch = z.infer<typeof CardPitchSchema>;

export async function aiCardPitch(
  profile: Record<string, unknown>,
  candidates: { id: string; name: string; bank: string; annualFee: number; joiningFee: number; ltf: boolean; commission: number; highlights: string; fit: number; blockers: string[] }[],
  language: string,
) {
  return structured(
    CardPitchSchema,
    `Customer profile (anonymised): ${JSON.stringify(profile)}
Candidate cards already filtered by eligibility rules, best fit first (fit = approval chance × agency commission):
${JSON.stringify(candidates)}
Pick the best card to pitch (bestCardId must be one of the candidate ids). Balance approval chance for the customer with commission for the agency, but the customer's benefit comes first. Language: ${language}.`,
  );
}

// ---------- Lead insight ----------
export const LeadInsightSchema = z.object({
  label: z.enum(["HOT", "WARM", "COLD"]),
  score: z.number().int().min(0).max(100),
  reason: z.string().describe("One sentence, Hinglish"),
  nextAction: z.string().describe("The single best next step for the agent"),
});
export async function aiLeadInsight(features: Record<string, unknown>, baseline: { score: number; reasons: string[] }) {
  return structured(
    LeadInsightSchema,
    `Lead features (anonymised): ${JSON.stringify(features)}
Rule-based baseline score: ${baseline.score}/100. Reasons: ${baseline.reasons.join("; ")}
Recent activity notes are included in features. Give a final score (stay within ±15 of the baseline unless the notes clearly justify more), a label (HOT ≥70, WARM 45-69, COLD <45), one-line reason, and the next best action.`,
    800,
  );
}

// ---------- WhatsApp message ----------
export const WhatsAppSchema = z.object({ message: z.string() });
export async function aiWhatsApp(input: {
  card: string;
  bank: string;
  highlights: string;
  purpose: string;
  language: string;
  tone: string;
  context?: string;
}) {
  return structured(
    WhatsAppSchema,
    `Write one WhatsApp message from the agent to a customer.
Card: ${input.bank} ${input.card}. Real highlights (use only these): ${input.highlights || "n/a"}
Purpose: ${input.purpose}. Language: ${input.language}. Tone: ${input.tone}.
${input.context ? `Context from the agent: ${redact(input.context)}` : ""}
Rules: under 70 words, address the customer as {name} ji, include the link placeholder {link} exactly once, sign off as {agent}. WhatsApp formatting (*bold*) allowed, at most 2 emojis. No false urgency.`,
    800,
  );
}

// ---------- Objection handling / call script ----------
export const ObjectionSchema = z.object({
  reply: z.string().describe("What the agent should say, natural spoken language"),
  tips: z.array(z.string()).max(3),
});
export async function aiObjection(objection: string, cardContext: string, language: string) {
  return structured(
    ObjectionSchema,
    `During a live call the customer said: "${redact(objection)}"
Card being pitched: ${cardContext || "not chosen yet"}
Give the agent a short, honest reply to say (2-4 sentences, ${language}) and up to 3 quick tips.`,
    800,
  );
}

export const ScriptSchema = z.object({
  opening: z.string(),
  discovery: z.array(z.string()).describe("3-4 qualifying questions"),
  pitch: z.string(),
  close: z.string(),
  objections: z.array(z.object({ objection: z.string(), reply: z.string() })).max(4),
});
export async function aiCallScript(profile: Record<string, unknown>, card: string, language: string) {
  return structured(
    ScriptSchema,
    `Create a short call script. Customer (anonymised): ${JSON.stringify(profile)}. Card: ${card || "help customer choose"}. Language: ${language}. Use {name} for the customer and {agent} for the agent. Include the 4 most likely objections for this profile.`,
    2000,
  );
}

// ---------- Call note summary ----------
export const NoteSummarySchema = z.object({
  summary: z.string().describe("Clean 1-2 line summary"),
  interest: z.enum(["HIGH", "MEDIUM", "LOW", "NONE"]),
  followUpInHours: z.number().nullable().describe("When to follow up, hours from now, or null"),
  suggestedStatus: z.enum(["CALLED", "INTERESTED", "NOT_INTERESTED", "APPLIED"]).nullable(),
  extracted: z.object({
    monthlyIncome: z.number().nullable(),
    cibil: z.number().nullable(),
    city: z.string().nullable(),
    employment: z.enum(["SALARIED", "SELF_EMPLOYED", "BUSINESS", "STUDENT", "OTHER"]).nullable(),
  }),
});
export async function aiSummarizeNote(note: string, nowIST: string) {
  return structured(
    NoteSummarySchema,
    `Agent's raw call note (may be messy Hinglish or voice-typed): "${redact(note)}"
Current time (IST): ${nowIST}. Extract a clean summary, interest level, follow-up timing (e.g. "kal 4 baje" → hours until tomorrow 4 PM), a suggested lead status, and any profile facts mentioned (monthly income in rupees, CIBIL, city, employment). Use null when not mentioned.`,
    1000,
  );
}

// ---------- Ask your data ----------
export async function aiAskData(question: string, data: unknown, role: string) {
  const res = await getClient().beta.messages.create({
    model: MODEL,
    max_tokens: 1500,
    system: SYSTEM + `\nYou answer questions about the agency's own performance data. Use ONLY the JSON provided. If the data cannot answer, say so. Use ₹ and Indian number format. Max 120 words. Asker role: ${role}.`,
    output_config: { effort: "low" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages: [{ role: "user", content: `Data:\n${JSON.stringify(data)}\n\nQuestion: ${redact(question)}` }],
  });
  if (res.stop_reason === "refusal") throw new Error("AI ne is sawal ka jawab nahi diya");
  return res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
}

// ---------- Coaching ----------
export const CoachSchema = z.object({
  headline: z.string(),
  strengths: z.array(z.string()).max(3),
  improve: z.array(z.object({ issue: z.string(), action: z.string() })).max(3),
});
export async function aiCoach(stats: unknown, teamAvg: unknown) {
  return structured(
    CoachSchema,
    `An agent's last-30-day funnel: ${JSON.stringify(stats)}
Team average for comparison: ${JSON.stringify(teamAvg)}
Give specific, kind, practical coaching in Hinglish: one headline, up to 3 strengths, up to 3 issues with a concrete action each. Ground every point in the numbers.`,
    1200,
  );
}
