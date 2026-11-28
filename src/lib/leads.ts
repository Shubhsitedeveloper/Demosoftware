import "server-only";
import { db } from "./db";
import { blindIndex, decrypt, encrypt } from "./crypto";
import { normalizePhone } from "./phone";
import { scoreLead } from "./scoring";
import type { CurrentUser } from "./auth";
import { canSeeFullPhone } from "./access";
import { maskPhone } from "./phone";

export type NewLeadInput = {
  name: string;
  phone: string;
  city?: string | null;
  monthlyIncome?: number | null;
  employment?: string | null;
  cibil?: number | null;
  age?: number | null;
  existingCards?: number | null;
  source?: string | null;
  consent?: boolean;
  assignedToId?: string | null;
};

export function phoneHash(normalized: string) {
  return blindIndex(`phone:${normalized}`);
}

/** Pick the active agent with the fewest open leads (balanced round-robin). */
export async function pickAgent(pool?: string[]): Promise<string | null> {
  const agents = await db.user.findMany({
    where: { active: true, role: "AGENT", ...(pool ? { id: { in: pool } } : {}) },
    select: { id: true, _count: { select: { leads: { where: { status: { in: ["NEW", "CALLED", "INTERESTED", "LINK_SENT"] } } } } } },
  });
  if (!agents.length) return null;
  agents.sort((a, b) => a._count.leads - b._count.leads);
  return agents[0].id;
}

export type CreateResult =
  | { ok: true; id: string }
  | { ok: false; reason: "invalid_phone" | "duplicate"; existingId?: string };

export async function createLead(input: NewLeadInput, by: CurrentUser, autoAssign = true): Promise<CreateResult> {
  const phone = normalizePhone(input.phone);
  if (!phone) return { ok: false, reason: "invalid_phone" };
  const hash = phoneHash(phone);
  const existing = await db.lead.findUnique({ where: { phoneHash: hash }, select: { id: true } });
  if (existing) return { ok: false, reason: "duplicate", existingId: existing.id };

  let assignedToId = input.assignedToId ?? null;
  if (!assignedToId && by.role === "AGENT") assignedToId = by.id;
  if (!assignedToId && autoAssign) {
    const pool =
      by.role === "TEAM_LEADER"
        ? (await db.user.findMany({ where: { leaderId: by.id }, select: { id: true } })).map((u) => u.id)
        : undefined;
    assignedToId = await pickAgent(pool);
  }
  const s = scoreLead({ ...input, status: "NEW", createdAt: new Date() });
  const lead = await db.lead.create({
    data: {
      name: input.name.trim().slice(0, 120),
      phoneEnc: encrypt(phone),
      phoneHash: hash,
      phoneLast4: phone.slice(-4),
      city: input.city?.trim() || null,
      monthlyIncome: input.monthlyIncome ?? null,
      employment: input.employment ?? null,
      cibil: input.cibil ?? null,
      age: input.age ?? null,
      existingCards: input.existingCards ?? null,
      source: input.source ?? "Manual",
      consent: !!input.consent,
      consentAt: input.consent ? new Date() : null,
      assignedToId,
      createdById: by.id,
      score: s.score,
      scoreLabel: s.label,
      scoreReason: s.reasons.join(" · "),
    },
  });
  return { ok: true, id: lead.id };
}

export function leadPhone(lead: { phoneEnc: string }): string {
  return decrypt(lead.phoneEnc);
}

export function displayPhone(user: CurrentUser, lead: { phoneEnc: string; phoneLast4: string }): string {
  if (canSeeFullPhone(user)) {
    const p = leadPhone(lead);
    return `+91 ${p.slice(0, 5)} ${p.slice(5)}`;
  }
  return maskPhone(lead.phoneLast4);
}

/** Recompute the rule-based score after any change to a lead. */
export async function rescoreLead(leadId: string) {
  const lead = await db.lead.findUnique({
    where: { id: leadId },
    include: { activities: { where: { type: "CALL" }, orderBy: { createdAt: "desc" }, take: 1 } },
  });
  if (!lead) return;
  const s = scoreLead({ ...lead, lastOutcome: lead.activities[0]?.outcome ?? null });
  await db.lead.update({ where: { id: leadId }, data: { score: s.score, scoreLabel: s.label, scoreReason: s.reasons.join(" · ") } });
}
