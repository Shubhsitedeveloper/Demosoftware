import "server-only";
import type { Lead } from "@prisma/client";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { displayPhone } from "@/lib/leads";
import { computeAgentPayout } from "@/lib/sales-core";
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
  consent: boolean;
  /** Products this lead already has a link/application for. */
  sentProductIds: string[];
  /** `youEarn` / `sharePercent` are set for agents only: their own share of the GroMo payout. */
  suggestion: { id: string; name: string; bank: string; fit: number; commission: number; youEarn: number | null; sharePercent: number | null; ltf: boolean; annualFee: number; reasons: string[] } | null;
};

export async function toCallingLead(user: CurrentUser, lead: Lead): Promise<CallingLead> {
  const [last, matches, sales] = await Promise.all([
    db.activity.findFirst({ where: { leadId: lead.id, OR: [{ note: { not: null }, type: { in: ["CALL", "NOTE"] } }, { type: "CALL" }] }, orderBy: { createdAt: "desc" } }),
    cardMatchesFor(lead),
    db.sale.findMany({ where: { leadId: lead.id }, select: { productId: true } }),
  ]);
  const agent = user.role === "AGENT";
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
    consent: lead.consent,
    sentProductIds: sales.map((x) => x.productId),
    lastNote: last?.note ?? null,
    lastOutcome: last?.outcome ?? null,
    suggestion: top
      ? {
          id: top.card.id, name: top.card.name, bank: top.card.bank, fit: top.fit, commission: top.card.commission,
          youEarn: agent ? computeAgentPayout(top.card.commission, user.payoutShare) : null,
          sharePercent: agent ? user.payoutShare : null,
          ltf: top.card.ltf, annualFee: top.card.annualFee, reasons: top.reasons,
        }
      : null,
  };
}
