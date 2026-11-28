"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { actionUser, type CurrentUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { audit } from "@/lib/audit";
import { canAssignTo } from "@/app/(app)/leads/_list/queries";
import { rescoreLead } from "@/lib/leads";
import { CALL_OUTCOMES, EMPLOYMENT, LEAD_STATUSES, type LeadStatus } from "@/lib/constants";
import { aiEnabled, aiSummarizeNote, aiLeadInsight, aiCardPitch, aiWhatsApp, redact, type CardPitch } from "@/lib/ai";
import { aiGuard } from "@/lib/ai-guard";
import { scoreLead } from "@/lib/scoring";
import { renderTemplate } from "@/lib/templates";
import { anonProfile, callingQueue, cardMatchesFor, scopedLead, todayProgress } from "./data";
import { toCallingLead, type CallingLead } from "./serialize";

const id = z.string().min(1).max(40);
const FUNNEL: LeadStatus[] = ["NEW", "CALLED", "INTERESTED", "LINK_SENT", "APPLIED", "APPROVED"];

async function mustLead(user: CurrentUser, leadId: string) {
  const lead = await scopedLead(user, leadId);
  if (!lead) throw new Error("Lead nahi mila ya aapke paas access nahi hai");
  return lead;
}

function refresh(leadId: string) {
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/leads");
  revalidatePath("/calling");
  revalidatePath("/followups");
}

// ---------------- Log call / note ----------------
const logSchema = z.object({
  leadId: id,
  outcome: z.enum(CALL_OUTCOMES).nullable(),
  note: z.string().max(2000).optional().default(""),
  status: z.enum(LEAD_STATUSES).nullable().optional(),
  followUpAt: z.string().datetime().nullable().optional(),
  profile: z
    .object({
      monthlyIncome: z.number().int().min(0).max(100_000_000).nullable().optional(),
      cibil: z.number().int().min(300).max(900).nullable().optional(),
      city: z.string().max(60).nullable().optional(),
      employment: z.enum(EMPLOYMENT).nullable().optional(),
    })
    .optional(),
});
export type LogCallInput = z.input<typeof logSchema>;

async function doLogCall(user: CurrentUser, raw: LogCallInput) {
  const input = logSchema.parse(raw);
  const lead = await mustLead(user, input.leadId);
  const note = input.note.trim() || null;
  if (!input.outcome && !note && !input.status && input.followUpAt === undefined) throw new Error("Outcome ya note daalein");

  const ops = [];
  const data: Record<string, unknown> = {};
  if (input.outcome) {
    ops.push(db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "CALL", outcome: input.outcome, note } }));
    data.callAttempts = { increment: 1 };
    data.lastContactAt = new Date();
  } else if (note) {
    ops.push(db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "NOTE", note } }));
  }
  let status = input.status ?? null;
  if (!status && input.outcome && lead.status === "NEW") status = "CALLED";
  if (input.outcome === "WRONG_NUMBER") status = "NOT_INTERESTED";
  if (status && status !== lead.status) {
    data.status = status;
    ops.push(db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "STATUS", note: `${lead.status} → ${status}` } }));
  }
  if (input.followUpAt !== undefined) {
    const at = input.followUpAt ? new Date(input.followUpAt) : null;
    data.nextFollowUpAt = at;
    if (at) ops.push(db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "FOLLOWUP", note: at.toISOString() } }));
  } else if (input.outcome && lead.nextFollowUpAt && lead.nextFollowUpAt <= new Date()) {
    data.nextFollowUpAt = null; // due follow-up handled
  }
  if (input.profile) {
    for (const [k, v] of Object.entries(input.profile)) if (v !== undefined && v !== null) data[k] = v;
  }
  ops.push(db.lead.update({ where: { id: lead.id }, data }));
  await db.$transaction(ops);
  await rescoreLead(lead.id);
  await audit(user.id, "lead.call_logged", "lead", lead.id, { outcome: input.outcome, status });
  refresh(lead.id);
}

export async function logCallAction(input: LogCallInput) {
  return run(async () => {
    const user = await actionUser();
    await doLogCall(user, input);
  }, "Save ho gaya");
}

// ---------------- Calling queue ----------------
export async function saveAndNextAction(input: LogCallInput | null, skip: string[]) {
  return run(async (): Promise<{ next: CallingLead | null; progress: Awaited<ReturnType<typeof todayProgress>> }> => {
    const user = await actionUser();
    if (input) await doLogCall(user, input);
    const exclude = z.array(id).max(500).parse(skip);
    const [lead] = await callingQueue(user.id, exclude, 1);
    const next = lead ? await toCallingLead(user, lead) : null;
    return { next, progress: await todayProgress(user.id) };
  });
}

// ---------------- Status / follow-up / profile ----------------
export async function updateStatusAction(leadId: string, status: string) {
  return run(async () => {
    const user = await actionUser();
    const s = z.enum(LEAD_STATUSES).parse(status);
    const lead = await mustLead(user, leadId);
    if (lead.status === s) return;
    await db.$transaction([
      db.lead.update({ where: { id: lead.id }, data: { status: s } }),
      db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "STATUS", note: `${lead.status} → ${s}` } }),
    ]);
    await rescoreLead(lead.id);
    await audit(user.id, "lead.status", "lead", lead.id, { from: lead.status, to: s });
    refresh(lead.id);
  }, "Status update ho gaya");
}

const profileSchema = z.object({
  name: z.string().trim().min(2, "Naam daalein").max(120),
  city: z.string().trim().max(60).nullable(),
  monthlyIncome: z.number().int().min(0).max(100_000_000).nullable(),
  employment: z.enum(EMPLOYMENT).nullable(),
  cibil: z.number().int().min(300, "CIBIL 300-900 hota hai").max(900, "CIBIL 300-900 hota hai").nullable(),
  age: z.number().int().min(18).max(100).nullable(),
  existingCards: z.number().int().min(0).max(30).nullable(),
  consent: z.boolean(),
});
export type ProfileInput = z.input<typeof profileSchema>;

export async function updateProfileAction(leadId: string, raw: ProfileInput) {
  return run(async () => {
    const user = await actionUser();
    const p = profileSchema.parse(raw);
    const lead = await mustLead(user, leadId);
    await db.lead.update({
      where: { id: lead.id },
      data: { ...p, city: p.city || null, consentAt: p.consent && !lead.consent ? new Date() : p.consent ? lead.consentAt : null },
    });
    await rescoreLead(lead.id);
    await audit(user.id, "lead.updated", "lead", lead.id, { fields: Object.keys(p) });
    refresh(lead.id);
  }, "Profile update ho gaya");
}

export async function reassignAction(leadId: string, userId: string | null) {
  return run(async () => {
    const user = await actionUser(["ADMIN", "TEAM_LEADER"]);
    const lead = await mustLead(user, leadId);
    if (userId) {
      // Same rule as bulk assign: active AGENT/TEAM_LEADER inside the caller's scope only.
      if (!(await canAssignTo(user, z.string().min(1).max(40).parse(userId)))) throw new Error("Is agent ko assign nahi kar sakte");
    }
    await db.$transaction([
      db.lead.update({ where: { id: lead.id }, data: { assignedToId: userId } }),
      db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "ASSIGN", note: userId ? `Assigned` : "Unassigned" } }),
    ]);
    await audit(user.id, "lead.reassigned", "lead", lead.id, { from: lead.assignedToId, to: userId });
    refresh(lead.id);
  }, "Lead assign ho gaya");
}

export async function toggleDncAction(leadId: string, dnc: boolean) {
  return run(async () => {
    const user = await actionUser();
    const lead = await mustLead(user, leadId);
    if (!dnc && user.role === "AGENT") throw new Error("DNC hatane ke liye Team Leader se kahein");
    await db.lead.update({ where: { id: lead.id }, data: { dnc, ...(dnc ? { nextFollowUpAt: null } : {}) } });
    await db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "NOTE", note: dnc ? "Do-Not-Call list mein daala" : "Do-Not-Call se hataya" } });
    await audit(user.id, dnc ? "lead.dnc_on" : "lead.dnc_off", "lead", lead.id);
    refresh(lead.id);
  }, dnc ? "Ab is number par call nahi hogi" : "DNC hata diya");
}

// ---------------- AI: note summary ----------------
export type NoteSuggestion = {
  summary: string;
  interest: "HIGH" | "MEDIUM" | "LOW" | "NONE";
  followUpAt: string | null;
  suggestedStatus: "CALLED" | "INTERESTED" | "NOT_INTERESTED" | "APPLIED" | null;
  extracted: { monthlyIncome: number | null; cibil: number | null; city: string | null; employment: string | null };
  ai: boolean;
};

function ruleNote(note: string): NoteSuggestion {
  const t = note.toLowerCase();
  const interest = /not interested|nahi chahiye|mana|no need/.test(t) ? "NONE" : /interest|chahiye|apply|haan|ok/.test(t) ? "HIGH" : "MEDIUM";
  let followUpAt: string | null = null;
  if (/kal|tomorrow/.test(t)) followUpAt = new Date(Date.now() + 24 * 3600000).toISOString();
  else if (/shaam|evening/.test(t)) followUpAt = new Date(Date.now() + 4 * 3600000).toISOString();
  const inc = /(\d{2,3})\s?(k|hazaar|000)/i.exec(note);
  const cib = /cibil\D{0,5}(\d{3})/i.exec(note);
  return {
    summary: note.trim().replace(/\s+/g, " ").slice(0, 300),
    interest,
    followUpAt,
    suggestedStatus: interest === "NONE" ? "NOT_INTERESTED" : interest === "HIGH" ? "INTERESTED" : "CALLED",
    extracted: { monthlyIncome: inc ? Number(inc[1]) * 1000 : null, cibil: cib ? Number(cib[1]) : null, city: null, employment: null },
    ai: false,
  };
}

export async function aiCleanNoteAction(note: string) {
  return run(async (): Promise<NoteSuggestion> => {
    const user = await actionUser();
    const text = z.string().trim().min(3, "Pehle note likhein").max(2000).parse(note);
    if (!aiEnabled()) return ruleNote(text);
    aiGuard(user);
    const nowIST = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "full", timeStyle: "short" }).format(new Date());
    const r = await aiSummarizeNote(text, nowIST);
    return {
      summary: r.summary,
      interest: r.interest,
      followUpAt: r.followUpInHours != null && r.followUpInHours > 0 && r.followUpInHours < 24 * 60 ? new Date(Date.now() + r.followUpInHours * 3600000).toISOString() : null,
      suggestedStatus: r.suggestedStatus,
      extracted: r.extracted,
      ai: true,
    };
  });
}

// ---------------- AI: lead score ----------------
export async function aiScoreAction(leadId: string) {
  return run(async () => {
    const user = await actionUser();
    const lead = await mustLead(user, leadId);
    const acts = await db.activity.findMany({ where: { leadId: lead.id }, orderBy: { createdAt: "desc" }, take: 6 });
    const base = scoreLead({ ...lead, lastOutcome: acts.find((a) => a.type === "CALL")?.outcome ?? null });
    if (!aiEnabled()) {
      await db.lead.update({ where: { id: lead.id }, data: { score: base.score, scoreLabel: base.label, scoreReason: base.reasons.join(" · ") } });
      refresh(lead.id);
      return { score: base.score, label: base.label, reason: base.reasons.join(" · "), nextAction: "", ai: false };
    }
    aiGuard(user);
    // Notes are free text typed by agents: scrub phone/PAN/email and the customer's name before they reach the model.
    const nameParts = lead.name.split(/\s+/).filter((p) => p.length >= 3).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const nameRe = nameParts.length ? new RegExp(`\\b(${nameParts.join("|")})\\b`, "gi") : null;
    const scrub = (t: string) => {
      const r = redact(t.slice(0, 200));
      return nameRe ? r.replace(nameRe, "[NAME]") : r;
    };
    const r = await aiLeadInsight(
      {
        ...anonProfile(lead),
        status: lead.status,
        callAttempts: lead.callAttempts,
        source: lead.source,
        daysSinceCreated: Math.round((Date.now() - lead.createdAt.getTime()) / 86400000),
        recentActivity: acts.map((a) => ({ type: a.type, outcome: a.outcome, note: a.note ? scrub(a.note) : null, daysAgo: Math.round((Date.now() - a.createdAt.getTime()) / 86400000) })),
      },
      base,
    );
    const reason = `${r.reason}${r.nextAction ? ` · Next: ${r.nextAction}` : ""}`;
    await db.lead.update({ where: { id: lead.id }, data: { score: r.score, scoreLabel: r.label, scoreReason: reason.slice(0, 500) } });
    await audit(user.id, "lead.ai_score", "lead", lead.id, { score: r.score, label: r.label });
    refresh(lead.id);
    return { ...r, ai: true };
  });
}

// ---------------- AI: card pitch ----------------
export async function aiPitchAction(leadId: string, language: string) {
  return run(async (): Promise<CardPitch & { ai: boolean }> => {
    const user = await actionUser();
    const lang = z.enum(["Hinglish", "English", "Hindi"]).parse(language);
    const lead = await mustLead(user, leadId);
    const matches = await cardMatchesFor(lead);
    const eligible = matches.filter((m) => m.eligible).slice(0, 5);
    if (!eligible.length) throw new Error("Is profile ke liye koi eligible card nahi mila. Income/CIBIL check karein ya secured card try karein.");
    if (!aiEnabled()) {
      const top = eligible[0];
      return {
        bestCardId: top.card.id,
        why: top.reasons.join(". ") || "Profile ke hisaab se sabse achha fit",
        pitch: `{name} ji, aapke profile ke hisaab se ${top.card.bank} ka ${top.card.name} card aapke liye perfect hai${top.card.ltf ? ", aur ye lifetime free hai" : ""}.`,
        backupCardId: eligible[1]?.card.id ?? null,
        caution: null,
        ai: false,
      };
    }
    aiGuard(user);
    const r = await aiCardPitch(
      anonProfile(lead),
      eligible.map((m) => ({ id: m.card.id, name: m.card.name, bank: m.card.bank, annualFee: m.card.annualFee, joiningFee: m.card.joiningFee, ltf: m.card.ltf, commission: m.card.commission, highlights: m.card.highlights, fit: m.fit, blockers: m.blockers })),
      lang,
    );
    if (!eligible.some((m) => m.card.id === r.bestCardId)) r.bestCardId = eligible[0].card.id;
    if (r.backupCardId && !eligible.some((m) => m.card.id === r.backupCardId)) r.backupCardId = null;
    await audit(user.id, "lead.ai_pitch", "lead", lead.id, { card: r.bestCardId });
    return { ...r, ai: true };
  });
}

// ---------------- Send GroMo link ----------------
async function resolveLink(user: CurrentUser, lead: { assignedToId: string | null }, productId: string) {
  const product = await db.product.findUnique({ where: { id: productId } });
  if (!product || !product.active) throw new Error("Card nahi mila");
  const ownerId = user.role === "AGENT" ? user.id : lead.assignedToId ?? user.id;
  const own = await db.productLink.findUnique({ where: { userId_productId: { userId: ownerId, productId } } });
  const url = own?.url ?? product.defaultLink;
  if (!url) throw new Error("Is card ka GroMo link save nahi hai. 'Cards & Links' mein apna link daalein.");
  return { product, url };
}

const msgSchema = z.object({
  leadId: id,
  productId: id,
  templateId: z.string().max(40).nullable(),
  useAi: z.boolean(),
  language: z.enum(["Hinglish", "English", "Hindi"]).default("Hinglish"),
  purpose: z.string().max(80).default("Share the application link after a call"),
  context: z.string().max(500).optional(),
});

export async function buildMessageAction(raw: z.input<typeof msgSchema>) {
  return run(async (): Promise<{ message: string; link: string; ai: boolean }> => {
    const user = await actionUser();
    const input = msgSchema.parse(raw);
    const lead = await mustLead(user, input.leadId);
    const { product, url } = await resolveLink(user, lead, input.productId);
    const vars = { name: lead.name.split(/\s+/)[0], card: product.name, bank: product.bank, link: url, agent: user.name.split(/\s+/)[0] };
    let body: string;
    let ai = false;
    if (input.useAi && aiEnabled()) {
      aiGuard(user);
      const r = await aiWhatsApp({ card: product.name, bank: product.bank, highlights: product.highlights, purpose: input.purpose, language: input.language, tone: "friendly, respectful", context: input.context });
      body = r.message.includes("{link}") ? r.message : `${r.message}\n\n{link}`;
      ai = true;
    } else {
      const tpl = input.templateId ? await db.template.findUnique({ where: { id: input.templateId } }) : await db.template.findFirst({ orderBy: { createdAt: "asc" } });
      body = tpl?.body ?? "Namaste {name} ji, {bank} {card} apply karne ka link: {link}\n— {agent}";
    }
    return { message: renderTemplate(body, vars), link: url, ai };
  });
}

const sendSchema = z.object({ leadId: id, productId: id, message: z.string().trim().min(5).max(2000), channel: z.enum(["WHATSAPP", "COPY"]) });

export async function sendLinkAction(raw: z.input<typeof sendSchema>) {
  return run(async (): Promise<{ dialUrl: string; link: string }> => {
    const user = await actionUser();
    const input = sendSchema.parse(raw);
    const lead = await mustLead(user, input.leadId);
    if (lead.dnc) throw new Error("Ye customer Do-Not-Call list mein hai");
    const { product, url } = await resolveLink(user, lead, input.productId);
    const owner = lead.assignedToId ?? user.id;
    const existing = await db.sale.findFirst({ where: { leadId: lead.id, productId: product.id } });
    const ops = [];
    if (existing) {
      ops.push(db.sale.update({ where: { id: existing.id }, data: { sentAt: new Date(), channel: input.channel } }));
    } else {
      ops.push(db.sale.create({ data: { leadId: lead.id, productId: product.id, userId: owner, status: "LINK_SENT", channel: input.channel } }));
    }
    ops.push(db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "LINK", note: `${product.bank} ${product.name} ka GroMo link ${input.channel === "WHATSAPP" ? "WhatsApp par bheja" : "copy kiya"}` } }));
    const idx = FUNNEL.indexOf(lead.status as LeadStatus);
    if (idx >= 0 && idx < FUNNEL.indexOf("LINK_SENT")) {
      ops.push(db.lead.update({ where: { id: lead.id }, data: { status: "LINK_SENT", lastContactAt: new Date() } }));
    } else {
      ops.push(db.lead.update({ where: { id: lead.id }, data: { lastContactAt: new Date() } }));
    }
    await db.$transaction(ops);
    await rescoreLead(lead.id);
    await audit(user.id, "lead.link_sent", "lead", lead.id, { product: product.id, channel: input.channel, reused: !!existing });
    refresh(lead.id);
    revalidatePath("/sales");
    return { dialUrl: `/api/leads/${lead.id}/dial?via=wa&text=${encodeURIComponent(input.message)}`, link: url };
  }, "Link record ho gaya");
}
