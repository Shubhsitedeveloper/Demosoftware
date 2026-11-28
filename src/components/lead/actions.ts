"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { actionUser, type CurrentUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { audit } from "@/lib/audit";
import { canAssignTo } from "@/app/(app)/leads/_list/queries";
import { contactBlock, rescoreLead, setSuppressed } from "@/lib/leads";
import { CALL_OUTCOMES, CLOSED_LEAD_STATUSES, EMPLOYMENT, MANUAL_LEAD_STATUSES, type LeadStatus } from "@/lib/constants";
import { aiEnabled, aiSummarizeNote, aiLeadInsight, aiCardPitch, aiWhatsApp, type CardPitch } from "@/lib/ai";
import { redact } from "@/lib/redact";
import { clampScore, clearsDueFollowUp, DUPLICATE_CALL_WINDOW_MS, followUpProblem, manualStatusProblem, scoreLabelFor, autoRetryAt } from "@/lib/lead-rules";
import { ruleNote } from "@/lib/notes-core";
import { mayStartApplication, nextSaleState } from "@/lib/sales-core";
import { isApplicationClash, isReferenceClash, moveOpenSales, syncLeadStatus } from "@/lib/sales";
import { dialTarget } from "@/lib/dial";
import { normRef } from "@/lib/gromo-report";
import { aiGuard } from "@/lib/ai-guard";
import { scoreLead } from "@/lib/scoring";
import { renderTemplate } from "@/lib/templates";
import { anonProfile, callingQueue, cardMatchesFor, scopedLead, todayProgress } from "./data";
import { toCallingLead, type CallingLead } from "./serialize";

const id = z.string().min(1).max(40);
const MANUAL = MANUAL_LEAD_STATUSES as [LeadStatus, ...LeadStatus[]];

async function mustLead(user: CurrentUser, leadId: string) {
  const lead = await scopedLead(user, leadId);
  if (!lead) throw new Error("Lead not found, or you do not have access to it");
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
  status: z.enum(MANUAL, "This status is set automatically from the customer's application").nullable().optional(),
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
  const now = new Date();
  if (!input.outcome && !note && !input.status && input.followUpAt === undefined) throw new Error("Select a call result or add a note");

  // Double tap / Ctrl+Enter twice: the same call saved again within a few seconds is one call.
  if (input.outcome || note) {
    const twin = await db.activity.findFirst({
      where: {
        leadId: lead.id,
        userId: user.id,
        type: input.outcome ? "CALL" : "NOTE",
        outcome: input.outcome ?? null,
        note,
        createdAt: { gte: new Date(now.getTime() - DUPLICATE_CALL_WINDOW_MS) },
      },
      select: { id: true },
    });
    if (twin) return;
  }

  const followUp = input.followUpAt ? new Date(input.followUpAt) : null;
  if (followUp) {
    const problem = followUpProblem(followUp, now);
    if (problem) throw new Error(problem);
    if (lead.dnc) throw new Error("This customer is on the Do-Not-Call list, so a follow-up cannot be set");
  }
  const hasFutureFollowUp = !!lead.nextFollowUpAt && lead.nextFollowUpAt > now;
  if (input.outcome === "CALLBACK" && !followUp && !hasFutureFollowUp) throw new Error("Pick a follow-up time for the call back");

  let status: LeadStatus | null = input.status ?? null;
  if (status === lead.status) status = null;
  if (status) {
    const problem = manualStatusProblem(lead.status, status);
    if (problem) throw new Error(problem);
  }
  if (!status && input.outcome && lead.status === "NEW") status = "CALLED";
  if (input.outcome === "WRONG_NUMBER" && !manualStatusProblem(lead.status, "NOT_INTERESTED")) status = "NOT_INTERESTED";
  if (status === lead.status) status = null;

  const ops = [];
  const data: Record<string, unknown> = {};
  if (input.outcome) {
    ops.push(db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "CALL", outcome: input.outcome, note } }));
    data.callAttempts = { increment: 1 };
    data.lastContactAt = now;
  } else if (note) {
    ops.push(db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "NOTE", note } }));
  }
  if (status) {
    data.status = status;
    ops.push(db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "STATUS", note: `${lead.status} → ${status}` } }));
  }
  if (status === "NOT_INTERESTED") {
    data.nextFollowUpAt = null; // a closed lead is never followed up
  } else if (input.followUpAt !== undefined) {
    data.nextFollowUpAt = followUp;
    if (followUp) ops.push(db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "FOLLOWUP", note: followUp.toISOString() } }));
  } else if (clearsDueFollowUp(input.outcome, lead.nextFollowUpAt, now)) {
    data.nextFollowUpAt = null; // spoke to the customer: the due follow-up is done
  } else if (!lead.dnc && !(CLOSED_LEAD_STATUSES as string[]).includes(status ?? lead.status) && (!lead.nextFollowUpAt || lead.nextFollowUpAt.getTime() <= now.getTime())) {
    // Not answered and no time chosen: come back later automatically instead of looping at the top of the queue.
    const retry = autoRetryAt(input.outcome, lead.callAttempts + 1, now);
    if (retry) data.nextFollowUpAt = retry;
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
  }, "Saved");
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
    const s = z.enum(MANUAL, "This status is set automatically from the customer's application").parse(status);
    const lead = await mustLead(user, leadId);
    if (lead.status === s) return;
    const problem = manualStatusProblem(lead.status, s);
    if (problem) throw new Error(problem);
    await db.$transaction([
      db.lead.update({ where: { id: lead.id }, data: { status: s, ...(s === "NOT_INTERESTED" ? { nextFollowUpAt: null } : {}) } }),
      db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "STATUS", note: `${lead.status} → ${s}` } }),
    ]);
    await rescoreLead(lead.id);
    await audit(user.id, "lead.status", "lead", lead.id, { from: lead.status, to: s });
    refresh(lead.id);
  }, "Status updated");
}

const profileSchema = z.object({
  name: z.string().trim().min(2, "Enter a name").max(120),
  city: z.string().trim().max(60).nullable(),
  monthlyIncome: z.number().int().min(0).max(100_000_000).nullable(),
  employment: z.enum(EMPLOYMENT).nullable(),
  cibil: z.number().int().min(300, "CIBIL must be between 300 and 900").max(900, "CIBIL must be between 300 and 900").nullable(),
  age: z.number().int().min(18).max(100).nullable(),
  existingCards: z.number().int().min(0).max(30).nullable(),
  consent: z.boolean(),
  consentSource: z.string().trim().max(120).nullable().optional(),
});
export type ProfileInput = z.input<typeof profileSchema>;

export async function updateProfileAction(leadId: string, raw: ProfileInput) {
  return run(async () => {
    const user = await actionUser();
    const p = profileSchema.parse(raw);
    const lead = await mustLead(user, leadId);
    const { consentSource, ...fields } = p;
    const granting = p.consent && !lead.consent;
    const withdrawing = !p.consent && lead.consent;
    if (granting && !consentSource) throw new Error("Say how the customer gave consent (for example: on a call today)");
    await db.lead.update({
      where: { id: lead.id },
      data: {
        ...fields,
        city: p.city || null,
        consentAt: granting ? new Date() : p.consent ? lead.consentAt : null,
        consentSource: granting ? consentSource : p.consent ? (consentSource || lead.consentSource) : null,
        ...(withdrawing ? { nextFollowUpAt: null } : {}),
      },
    });
    await rescoreLead(lead.id);
    await audit(user.id, "lead.updated", "lead", lead.id, { fields: Object.keys(fields) });
    if (granting) await audit(user.id, "lead.consent_recorded", "lead", lead.id, { source: consentSource });
    if (withdrawing) await audit(user.id, "lead.consent_withdrawn", "lead", lead.id);
    refresh(lead.id);
  }, "Profile updated");
}

/** One-tap consent capture: the customer agreed, and we record how and when. */
export async function recordConsentAction(leadId: string, source: string) {
  return run(async () => {
    const user = await actionUser();
    const src = z.string().trim().min(3, "Say how the customer gave consent").max(120).parse(source);
    const lead = await mustLead(user, leadId);
    if (lead.dnc) throw new Error("This customer is on the Do-Not-Call list");
    if (lead.consent) return;
    await db.$transaction([
      db.lead.update({ where: { id: lead.id }, data: { consent: true, consentAt: new Date(), consentSource: src } }),
      db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "NOTE", note: `Consent recorded: ${src}` } }),
    ]);
    await audit(user.id, "lead.consent_recorded", "lead", lead.id, { source: src });
    refresh(lead.id);
  }, "Consent recorded");
}

export async function reassignAction(leadId: string, userId: string | null) {
  return run(async () => {
    const user = await actionUser(["ADMIN", "TEAM_LEADER"]);
    const lead = await mustLead(user, leadId);
    if (userId) {
      // Same rule as bulk assign: active AGENT/TEAM_LEADER inside the caller's scope only.
      if (!(await canAssignTo(user, z.string().min(1).max(40).parse(userId)))) throw new Error("You cannot assign leads to this agent");
    }
    const salesMoved = await db.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: lead.id }, data: { assignedToId: userId } });
      await tx.activity.create({ data: { leadId: lead.id, userId: user.id, type: "ASSIGN", note: userId ? `Assigned` : "Unassigned" } });
      return moveOpenSales([lead.id], userId, tx);
    });
    await audit(user.id, "lead.reassigned", "lead", lead.id, { from: lead.assignedToId, to: userId, salesMoved });
    refresh(lead.id);
  }, "Lead assigned");
}

export async function toggleDncAction(leadId: string, dnc: boolean) {
  return run(async () => {
    const user = await actionUser();
    const lead = await mustLead(user, leadId);
    if (!dnc && user.role === "AGENT") throw new Error("Ask your Team Leader to remove Do-Not-Call");
    await db.lead.update({ where: { id: lead.id }, data: { dnc, ...(dnc ? { nextFollowUpAt: null } : {}) } });
    await setSuppressed(lead.phoneHash, dnc, dnc ? "Do-Not-Call set on lead" : undefined);
    await db.activity.create({ data: { leadId: lead.id, userId: user.id, type: "NOTE", note: dnc ? "Added to Do-Not-Call list" : "Removed from Do-Not-Call list" } });
    await audit(user.id, dnc ? "lead.dnc_on" : "lead.dnc_off", "lead", lead.id);
    refresh(lead.id);
  }, dnc ? "This number will no longer be called" : "Do-Not-Call removed");
}

// ---------------- AI: note summary ----------------
export type NoteSuggestion = {
  summary: string;
  interest: "HIGH" | "MEDIUM" | "LOW" | "NONE";
  followUpAt: string | null;
  suggestedStatus: "CALLED" | "INTERESTED" | "NOT_INTERESTED" | null;
  extracted: { monthlyIncome: number | null; cibil: number | null; city: string | null; employment: string | null };
  ai: boolean;
};

export async function aiCleanNoteAction(note: string, leadId?: string) {
  return run(async (): Promise<NoteSuggestion> => {
    const user = await actionUser();
    const text = z.string().trim().min(3, "Write a note first").max(2000).parse(note);
    if (!aiEnabled()) return { ...ruleNote(text), ai: false };
    await aiGuard(user);
    // The customer's name must never reach the model: scrub it along with phones, PAN and emails.
    const lead = leadId ? await scopedLead(user, id.parse(leadId)) : null;
    const safe = redact(text, [lead?.name]);
    const nowIST = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "full", timeStyle: "short" }).format(new Date());
    const r = await aiSummarizeNote(safe, nowIST);
    // Application statuses come from the sale, never from a note.
    const suggested = r.suggestedStatus === "APPLIED" ? "INTERESTED" : r.suggestedStatus;
    return {
      summary: r.summary,
      interest: r.interest,
      followUpAt: r.followUpInHours != null && r.followUpInHours > 0 && r.followUpInHours < 24 * 60 ? new Date(Date.now() + r.followUpInHours * 3600000).toISOString() : null,
      suggestedStatus: suggested,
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
    await aiGuard(user);
    // Notes are free text typed by agents: scrub phone/PAN/email and the customer's name before they reach the model.
    const scrub = (t: string) => redact(t.slice(0, 200), [lead.name]);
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
    // The model only fine-tunes the rule-based score: never more than 15 points either way.
    const score = clampScore(r.score, base.score);
    const scoreLabel = scoreLabelFor(score);
    const reason = `${r.reason}${r.nextAction ? ` · Next: ${r.nextAction}` : ""}`;
    await db.lead.update({ where: { id: lead.id }, data: { score, scoreLabel, scoreReason: reason.slice(0, 500) } });
    await audit(user.id, "lead.ai_score", "lead", lead.id, { score, label: scoreLabel, aiScore: r.score });
    refresh(lead.id);
    return { ...r, score, label: scoreLabel, ai: true };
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
    if (!eligible.length) throw new Error("No eligible card found for this profile. Check income and CIBIL, or try a secured card.");
    // The agent reads the pitch aloud, so placeholders are filled in here (the names never go to the model).
    const who = { name: lead.name.trim().split(/\s+/)[0] || "there", agent: user.name.trim().split(/\s+/)[0] || "your advisor" };
    if (!aiEnabled()) {
      const top = eligible[0];
      const fee = top.card.ltf ? "It is lifetime free, so there is no joining or annual fee." : top.card.annualFee > 0 ? `The annual fee is ₹${top.card.annualFee.toLocaleString("en-IN")}.` : "";
      return {
        bestCardId: top.card.id,
        why: top.reasons.join(". ") || "Best fit for this profile",
        pitch: `Hello ${who.name}, this is ${who.agent}. Based on your profile, the ${top.card.bank} ${top.card.name} card looks like a good fit for you. ${fee} Shall I send you the application link?`.replace(/\s+/g, " "),
        backupCardId: eligible[1]?.card.id ?? null,
        caution: null,
        ai: false,
      };
    }
    await aiGuard(user);
    const r = await aiCardPitch(
      anonProfile(lead),
      eligible.map((m) => ({ id: m.card.id, name: m.card.name, bank: m.card.bank, annualFee: m.card.annualFee, joiningFee: m.card.joiningFee, ltf: m.card.ltf, commission: m.card.commission, highlights: m.card.highlights, fit: m.fit, blockers: m.blockers })),
      lang,
    );
    if (!eligible.some((m) => m.card.id === r.bestCardId)) r.bestCardId = eligible[0].card.id;
    if (r.backupCardId && !eligible.some((m) => m.card.id === r.backupCardId)) r.backupCardId = null;
    await audit(user.id, "lead.ai_pitch", "lead", lead.id, { card: r.bestCardId });
    return { ...r, pitch: renderTemplate(r.pitch, who), why: renderTemplate(r.why, who), ai: true };
  });
}

// ---------------- Send GroMo link ----------------
async function resolveLink(user: CurrentUser, lead: { assignedToId: string | null }, productId: string) {
  const product = await db.product.findUnique({ where: { id: productId } });
  if (!product || !product.active) throw new Error("Card not found");
  const ownerId = user.role === "AGENT" ? user.id : lead.assignedToId ?? user.id;
  const own = await db.productLink.findUnique({ where: { userId_productId: { userId: ownerId, productId } } });
  const url = own?.url ?? product.defaultLink;
  if (!url) throw new Error("No GroMo link is saved for this card. Add your link under Cards & Links.");
  return { product, url };
}

const LINK_FALLBACK = "Hi {name}, here is the link to apply for the {bank} {card}: {link}\n- {agent}";
/** Only templates that carry the application link may be used to send a link. */
const isLinkTemplate = (body: string) => body.includes("{link}");
const isFollowUpTemplate = (t: { name: string; body: string }) => /follow|remind|again/i.test(`${t.name} ${t.body}`);

function mustContact(lead: { dnc: boolean; consent: boolean }) {
  const block = contactBlock(lead);
  if (block) throw new Error(block);
}

/** What the Send-link dialog may offer for this lead. */
export async function linkOptionsAction(leadId: string) {
  return run(async (): Promise<{ templates: { id: string; name: string; followUp: boolean }[]; sentProductIds: string[]; block: string | null }> => {
    const user = await actionUser();
    const lead = await mustLead(user, leadId);
    const [templates, sales] = await Promise.all([
      db.template.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, name: true, body: true } }),
      db.sale.findMany({ where: { leadId: lead.id }, select: { productId: true, status: true } }),
    ]);
    // A card counts as "sent" while an application for it is live; after a rejection a new link is a re-application.
    const byCard = new Map<string, { status: string }[]>();
    for (const x of sales) byCard.set(x.productId, [...(byCard.get(x.productId) ?? []), x]);
    return {
      templates: templates.filter((t) => isLinkTemplate(t.body)).map((t) => ({ id: t.id, name: t.name, followUp: isFollowUpTemplate(t) })),
      sentProductIds: [...byCard].flatMap(([pid, list]) => (mayStartApplication(list) ? [] : [pid])),
      block: contactBlock(lead),
    };
  });
}

const msgSchema = z.object({
  leadId: id,
  productId: id,
  templateId: z.string().max(40).nullable(),
  useAi: z.boolean(),
  language: z.enum(["Hinglish", "English", "Hindi"]).default("English"),
  purpose: z.string().max(80).default("Share the application link after a call"),
  context: z.string().max(500).optional(),
});

export async function buildMessageAction(raw: z.input<typeof msgSchema>) {
  return run(async (): Promise<{ message: string; link: string; ai: boolean }> => {
    const user = await actionUser();
    const input = msgSchema.parse(raw);
    const lead = await mustLead(user, input.leadId);
    mustContact(lead);
    const { product, url } = await resolveLink(user, lead, input.productId);
    const vars = { name: lead.name.split(/\s+/)[0], card: product.name, bank: product.bank, link: url, agent: user.name.split(/\s+/)[0] };
    const resend = !mayStartApplication(await db.sale.findMany({ where: { leadId: lead.id, productId: product.id }, select: { status: true } }));
    let body: string;
    let ai = false;
    if (input.useAi && aiEnabled()) {
      await aiGuard(user);
      const r = await aiWhatsApp({
        card: product.name,
        bank: product.bank,
        highlights: product.highlights,
        purpose: resend ? "Friendly reminder: share the application link again" : input.purpose,
        language: input.language,
        tone: "friendly, respectful",
        context: input.context ? redact(input.context, [lead.name]) : undefined,
      });
      body = r.message.includes("{link}") ? r.message : `${r.message}\n\n{link}`;
      ai = true;
    } else {
      const all = (await db.template.findMany({ orderBy: { createdAt: "asc" } })).filter((t) => isLinkTemplate(t.body));
      const tpl = (input.templateId ? all.find((t) => t.id === input.templateId) : null) ?? (resend ? all.find(isFollowUpTemplate) : null) ?? all[0];
      body = tpl?.body ?? LINK_FALLBACK;
    }
    return { message: renderTemplate(body, vars), link: url, ai };
  });
}

const sendSchema = z.object({ leadId: id, productId: id, message: z.string().trim().min(5).max(2000), channel: z.enum(["WHATSAPP", "COPY"]) });

export async function sendLinkAction(raw: z.input<typeof sendSchema>) {
  return run(async (): Promise<{ dialUrl: string; link: string; resent: boolean }> => {
    const user = await actionUser();
    const input = sendSchema.parse(raw);
    const lead = await mustLead(user, input.leadId);
    mustContact(lead);
    const { product, url } = await resolveLink(user, lead, input.productId);
    if (!input.message.includes(url)) throw new Error("The message must contain the application link. Rebuild the message and try again.");
    let dialUrl = "";
    if (input.channel === "WHATSAPP") {
      // The message goes straight into the WhatsApp link here, never through a URL of ours (no server logs).
      const dial = await dialTarget(user, lead.id, "wa", input.message);
      if (!dial.ok) throw new Error(dial.error);
      dialUrl = dial.url;
    }
    const owner = lead.assignedToId ?? user.id;
    const now = new Date();
    // One customer, one card: a new sale (application) only when none is live. After every earlier application
    // for the card was rejected, the link starts a re-application (a new sale, told apart later by its reference).
    const record = () =>
      db.$transaction(async (tx) => {
        const sales = await tx.sale.findMany({ where: { leadId: lead.id, productId: product.id }, select: { id: true, status: true }, orderBy: { sentAt: "desc" } });
        const fresh = mayStartApplication(sales);
        const open = sales.find((s) => s.status === "LINK_SENT");
        if (fresh) {
          await tx.sale.create({ data: { leadId: lead.id, productId: product.id, userId: owner, status: "LINK_SENT", channel: input.channel } });
        } else if (open) {
          // The lead may have changed hands since the first link: the open application follows the lead.
          await moveOpenSales([lead.id], owner, tx);
          // A reminder for a link that is still open. Decided/applied applications keep their dates.
          await tx.sale.update({ where: { id: open.id }, data: { sentAt: now, channel: input.channel } });
        }
        const how = fresh ? (sales.length ? " (new application after a rejection)" : "") : " (reminder)";
        await tx.activity.create({
          data: { leadId: lead.id, userId: user.id, type: "LINK", note: `GroMo link for ${product.bank} ${product.name} ${input.channel === "WHATSAPP" ? "sent on WhatsApp" : "copied"}${how}` },
        });
        await tx.lead.update({ where: { id: lead.id }, data: { lastContactAt: now } });
        await syncLeadStatus(lead.id, tx);
        return fresh ? null : sales[0];
      });
    // Two sends at the same moment: the second one's new sale clashes with the first one's, and it is a reminder.
    const existing = await record().catch((e) => {
      if (isApplicationClash(e)) return record();
      throw e;
    });
    await rescoreLead(lead.id);
    await audit(user.id, "lead.link_sent", "lead", lead.id, { product: product.id, channel: input.channel, reused: !!existing });
    refresh(lead.id);
    revalidatePath("/sales");
    return { dialUrl, link: url, resent: !!existing };
  }, "Link recorded");
}

// ---------------- Mark applied (customer finished the GroMo form) ----------------
const appliedSchema = z.object({
  saleId: id,
  reference: z.string().trim().max(60).regex(/^[\w\-/. ]*$/, "Reference can contain only letters, numbers, - / .").optional().default(""),
});

const REF_TAKEN = "This GroMo reference is already saved on another application. Check the number and try again.";

export async function markAppliedAction(raw: z.input<typeof appliedSchema>) {
  return run(async () => {
    const user = await actionUser();
    const input = appliedSchema.parse(raw);
    const sale = await db.sale.findUnique({
      where: { id: input.saleId },
      include: { product: { select: { name: true, bank: true, commission: true } }, user: { select: { payoutShare: true } } },
    });
    // Access is decided by the lead's scope; an agent may only move their own sale.
    const lead = sale ? await scopedLead(user, sale.leadId) : null;
    if (!sale || !lead) throw new Error("Application not found, or you do not have access to it");
    if (user.role === "AGENT" && sale.userId !== user.id) throw new Error("Only the agent who sent this link can mark it as applied");
    if (sale.status !== "LINK_SENT") throw new Error(`This application is already ${sale.status === "APPLIED" ? "marked as applied" : "decided"}`);

    const reference = normRef(input.reference) || null;
    if (reference) {
      // A GroMo reference identifies exactly one application: it can never be claimed twice.
      const taken = await db.sale.findFirst({ where: { referenceKey: reference, NOT: { id: sale.id } }, select: { id: true } });
      if (taken) throw new Error(REF_TAKEN);
    }
    const next = nextSaleState(sale, "APPLIED", { commission: sale.product.commission, sharePercent: sale.user.payoutShare });
    // The unique reference key decides a race between two people saving the same reference.
    await db.$transaction(async (tx) => {
      const done = await tx.sale.updateMany({
        where: { id: sale.id, status: "LINK_SENT" },
        data: { status: next.status, earning: next.earning, agentPayout: next.agentPayout, appliedAt: next.appliedAt, decidedAt: next.decidedAt, ...(reference && !sale.reference ? { reference } : {}) },
      });
      if (done.count === 0) return; // someone else updated it a moment ago
      await tx.activity.create({
        data: { leadId: sale.leadId, userId: user.id, type: "STATUS", note: `${lead.status} → APPLIED` },
      });
      await syncLeadStatus(sale.leadId, tx);
    }).catch((e) => {
      throw isReferenceClash(e) ? new Error(REF_TAKEN) : e;
    });
    await rescoreLead(sale.leadId);
    await audit(user.id, "sale.applied", "sale", sale.id, { lead: sale.leadId, reference: reference && !sale.reference ? reference : undefined });
    refresh(sale.leadId);
    revalidatePath("/sales");
    revalidatePath("/dashboard");
  }, "Marked as applied");
}
