import "server-only";
import type { Lead } from "@prisma/client";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { displayPhone } from "@/lib/leads";
import { cardMatchesFor } from "./data";

export type CallingLead = {
  id: string;
  name: string;
  phone: string;
  city: string | null;
  monthlyIncome: number | null;
  employment: string | null;
  cibil: number | null;
  age: number | null;
  status: string;
  score: number | null;
  scoreLabel: string | null;
  scoreReason: string | null;
  callAttempts: number;
  nextFollowUpAt: string | null;
  lastContactAt: string | null;
  source: string | null;
  lastNote: string | null;
  lastOutcome: string | null;
  suggestion: { id: string; name: string; bank: string; fit: number; commission: number; ltf: boolean; reasons: string[] } | null;
};

export async function toCallingLead(user: CurrentUser, lead: Lead): Promise<CallingLead> {
  const [last, matches] = await Promise.all([
    db.activity.findFirst({ where: { leadId: lead.id, OR: [{ note: { not: null }, type: { in: ["CALL", "NOTE"] } }, { type: "CALL" }] }, orderBy: { createdAt: "desc" } }),
    cardMatchesFor(lead),
  ]);
  const top = matches.find((m) => m.eligible);
  return {
    id: lead.id,
    name: lead.name,
    phone: displayPhone(user, lead),
    city: lead.city,
    monthlyIncome: lead.monthlyIncome,
    employment: lead.employment,
    cibil: lead.cibil,
    age: lead.age,
    status: lead.status,
    score: lead.score,
    scoreLabel: lead.scoreLabel,
    scoreReason: lead.scoreReason,
    callAttempts: lead.callAttempts,
    nextFollowUpAt: lead.nextFollowUpAt?.toISOString() ?? null,
    lastContactAt: lead.lastContactAt?.toISOString() ?? null,
    source: lead.source,
    lastNote: last?.note ?? null,
    lastOutcome: last?.outcome ?? null,
    suggestion: top
      ? { id: top.card.id, name: top.card.name, bank: top.card.bank, fit: top.fit, commission: top.card.commission, ltf: top.card.ltf, reasons: top.reasons }
      : null,
  };
}
