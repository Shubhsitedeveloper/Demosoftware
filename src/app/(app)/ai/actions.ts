"use server";

import { z } from "zod";
import { namesMentioned } from "@/lib/ai-names";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { aiAskData, aiCallScript, aiCoach, aiEnabled, aiObjection, type CoachSchema, type ObjectionSchema, type ScriptSchema } from "@/lib/ai";
import { aiGuard } from "@/lib/ai-guard";
import { visibleUserIds } from "@/lib/access";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { EMPLOYMENT } from "@/lib/constants";
import { performanceStats, teamAverage } from "./_stats";
import { fallbackCoach, fallbackDataSummary, fallbackObjection, fallbackScript, fillSpoken } from "./_fallbacks";
import { redact } from "@/lib/redact";
import { getSetting } from "@/lib/settings";

type Objection = z.infer<typeof ObjectionSchema>;
type Script = z.infer<typeof ScriptSchema>;
type Coach = z.infer<typeof CoachSchema>;

const LANG = z.enum(["English", "Hinglish", "Hindi"]).default("English");

/** Why an answer is rule-based: no key configured, or the AI call failed just now. */
type Source = { ai: boolean; reason?: "off" | "error" };

async function loadCard(productId?: string | null) {
  if (!productId) return null;
  return db.product.findFirst({ where: { id: productId, active: true } });
}

function cardContext(p: Awaited<ReturnType<typeof loadCard>>) {
  if (!p) return "";
  return `${p.bank} ${p.name}. Joining fee ₹${p.joiningFee}, annual fee ₹${p.annualFee}${p.ltf ? " (lifetime free)" : ""}. Highlights: ${p.highlights.replace(/\n/g, "; ")}`;
}

export async function objectionAction(input: { objection: string; productId?: string | null; language?: string }) {
  return run<{ result: Objection } & Source>(async () => {
    const user = await actionUser();
    const v = z.object({ objection: z.string().trim().min(2, "Enter the objection").max(500), productId: z.string().max(40).nullish(), language: LANG }).parse(input);
    const card = await loadCard(v.productId);
    const fallback = () => fallbackObjection(v.objection, { card, language: v.language });
    if (!aiEnabled()) return { result: fallback(), ai: false, reason: "off" };
    await aiGuard(user);
    try {
      const r = await aiObjection(v.objection, cardContext(card), v.language, await namesMentioned(v.objection));
      return { result: { reply: fillSpoken(r.reply, user.name, v.language), tips: r.tips }, ai: true };
    } catch (e) {
      console.error("aiObjection", e instanceof Error ? e.message : e);
      return { result: fallback(), ai: false, reason: "error" };
    }
  });
}

export async function scriptAction(input: Record<string, unknown>) {
  return run<{ result: Script } & Source>(async () => {
    const user = await actionUser();
    const v = z
      .object({
        monthlyIncome: z.coerce.number().int().min(0).max(10_000_000).nullish(),
        cibil: z.coerce.number().int().min(300).max(900).nullish(),
        city: z.string().trim().max(60).nullish(),
        employment: z.enum(EMPLOYMENT).nullish(),
        age: z.coerce.number().int().min(18).max(80).nullish(),
        productId: z.string().max(40).nullish(),
        language: LANG,
      })
      .parse(input);
    const [p, agency] = await Promise.all([loadCard(v.productId), getSetting("agencyName")]);
    const fallback = () => fallbackScript(p, { language: v.language, agentName: user.name, agency });
    if (!aiEnabled()) return { result: fallback(), ai: false, reason: "off" };
    await aiGuard(user);
    const profile = {
      monthlyIncome: v.monthlyIncome ?? "unknown",
      cibil: v.cibil ?? "unknown",
      // City is typed by the agent: scrub it like any other free text.
      city: v.city ? redact(v.city) : "unknown",
      employment: v.employment ?? "unknown",
      age: v.age ?? "unknown",
    };
    try {
      const r = await aiCallScript(profile, cardContext(p), v.language);
      const f = (t: string) => fillSpoken(t, user.name, v.language);
      return {
        result: { opening: f(r.opening), discovery: r.discovery.map(f), pitch: f(r.pitch), close: f(r.close), objections: r.objections.map((o) => ({ objection: o.objection, reply: f(o.reply) })) },
        ai: true,
      };
    } catch (e) {
      console.error("aiCallScript", e instanceof Error ? e.message : e);
      return { result: fallback(), ai: false, reason: "error" };
    }
  });
}

export async function askDataAction(input: { question: string }) {
  return run<{ answer: string; stats: Awaited<ReturnType<typeof performanceStats>> } & Source>(async () => {
    const user = await actionUser();
    const v = z.object({ question: z.string().trim().min(3, "Enter a question").max(400) }).parse(input);
    const ids = await visibleUserIds(user);
    const stats = await performanceStats(ids, new Date(Date.now() - 30 * 86400000), user.role === "AGENT");
    const summary = () => fallbackDataSummary(stats, user.role);
    if (!aiEnabled()) return { answer: summary(), ai: false, reason: "off", stats };
    await aiGuard(user);
    // Aggregates only: team member names and totals. No customer names, phones or ids ever go in here.
    const data = {
      period: "last 30 days",
      scope: user.role === "AGENT" ? "only this agent" : user.role === "TEAM_LEADER" ? "this team" : "whole agency",
      total: stats.total,
      agents: stats.agents.map(({ id: _id, ...rest }) => rest),
      cards: stats.cards,
      sources: stats.sources,
    };
    // Any customer name typed into the question is removed before it leaves the server. The question itself is not logged.
    const question = redact(v.question, await namesMentioned(v.question));
    await audit(user.id, "ai.ask_data", undefined, undefined, { length: question.length });
    try {
      return { answer: await aiAskData(question, data, user.role), ai: true, stats };
    } catch (e) {
      console.error("aiAskData", e instanceof Error ? e.message : e);
      return { answer: summary(), ai: false, reason: "error", stats };
    }
  });
}

export async function coachAction(input: { agentId: string }) {
  return run<{ result: Coach; me: Record<string, number>; avg: Record<string, number> } & Source>(async () => {
    const user = await actionUser();
    const v = z.object({ agentId: z.string().min(1).max(40) }).parse(input);
    const ids = await visibleUserIds(user);
    if (ids && !ids.includes(v.agentId)) throw new Error("You can't view this agent's data");
    const since = new Date(Date.now() - 30 * 86400000);
    // Compare with the people this user is allowed to see (own team for a leader), never the whole agency's numbers.
    const agentsAll = await db.user.findMany({
      where: { active: true, role: "AGENT", ...(ids && user.role !== "AGENT" ? { id: { in: ids } } : {}) },
      select: { id: true },
    });
    const stats = await performanceStats([...new Set(agentsAll.map((a) => a.id).concat(v.agentId))], since, true);
    const row = stats.agents.find((a) => a.id === v.agentId);
    const me = row
      ? { calls: row.calls, connected: row.connected, linksSent: row.linksSent, applied: row.applied, approved: row.approved, rejected: row.rejected, earning: row.earning }
      : { calls: 0, connected: 0, linksSent: 0, applied: 0, approved: 0, rejected: 0, earning: 0 };
    const avg = teamAverage(stats.agents.filter((a) => agentsAll.some((x) => x.id === a.id)));
    if (!aiEnabled()) return { result: fallbackCoach(me, avg), ai: false, reason: "off", me, avg };
    await aiGuard(user);
    try {
      return { result: await aiCoach(me, avg), ai: true, me, avg };
    } catch (e) {
      console.error("aiCoach", e instanceof Error ? e.message : e);
      return { result: fallbackCoach(me, avg), ai: false, reason: "error", me, avg };
    }
  });
}
