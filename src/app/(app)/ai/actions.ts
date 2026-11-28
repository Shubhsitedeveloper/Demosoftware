"use server";

import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { aiAskData, aiCallScript, aiCoach, aiEnabled, aiObjection, type CoachSchema, type ObjectionSchema, type ScriptSchema } from "@/lib/ai";
import { aiGuard } from "@/lib/ai-guard";
import { visibleUserIds } from "@/lib/access";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { EMPLOYMENT } from "@/lib/constants";
import { performanceStats, teamAverage } from "./_stats";
import { fallbackCoach, fallbackObjection, fallbackScript } from "./_fallbacks";

type Objection = z.infer<typeof ObjectionSchema>;
type Script = z.infer<typeof ScriptSchema>;
type Coach = z.infer<typeof CoachSchema>;

const LANG = z.enum(["English", "Hinglish", "Hindi"]).default("English");

async function cardContext(productId?: string | null) {
  if (!productId) return "";
  const p = await db.product.findFirst({ where: { id: productId, active: true } });
  if (!p) return "";
  return `${p.bank} ${p.name}. Joining fee ₹${p.joiningFee}, annual fee ₹${p.annualFee}${p.ltf ? " (lifetime free)" : ""}. Highlights: ${p.highlights.replace(/\n/g, "; ")}`;
}

export async function objectionAction(input: { objection: string; productId?: string | null; language?: string }) {
  return run<{ result: Objection; ai: boolean }>(async () => {
    const user = await actionUser();
    const v = z.object({ objection: z.string().trim().min(2, "Enter the objection").max(500), productId: z.string().max(40).nullish(), language: LANG }).parse(input);
    if (!aiEnabled()) return { result: fallbackObjection(v.objection), ai: false };
    aiGuard(user);
    const ctx = await cardContext(v.productId);
    try {
      return { result: await aiObjection(v.objection, ctx, v.language), ai: true };
    } catch (e) {
      console.error("aiObjection", e);
      return { result: fallbackObjection(v.objection), ai: false };
    }
  });
}

export async function scriptAction(input: Record<string, unknown>) {
  return run<{ result: Script; ai: boolean }>(async () => {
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
    const p = v.productId ? await db.product.findFirst({ where: { id: v.productId, active: true } }) : null;
    const card = p ? `${p.bank} ${p.name}` : "";
    if (!aiEnabled()) return { result: fallbackScript(card), ai: false };
    aiGuard(user);
    const profile = {
      monthlyIncome: v.monthlyIncome ?? "unknown",
      cibil: v.cibil ?? "unknown",
      city: v.city || "unknown",
      employment: v.employment ?? "unknown",
      age: v.age ?? "unknown",
    };
    try {
      return { result: await aiCallScript(profile, p ? await cardContext(p.id) : "", v.language), ai: true };
    } catch (e) {
      console.error("aiCallScript", e);
      return { result: fallbackScript(card), ai: false };
    }
  });
}

export async function askDataAction(input: { question: string }) {
  return run<{ answer: string | null; ai: boolean; stats: Awaited<ReturnType<typeof performanceStats>> }>(async () => {
    const user = await actionUser();
    const v = z.object({ question: z.string().trim().min(3, "Enter a question").max(400) }).parse(input);
    const ids = await visibleUserIds(user);
    const stats = await performanceStats(ids, new Date(Date.now() - 30 * 86400000));
    if (!aiEnabled()) return { answer: null, ai: false, stats };
    aiGuard(user);
    // strip ids before sending
    const data = {
      period: "last 30 days",
      scope: user.role === "AGENT" ? "only this agent" : user.role === "TEAM_LEADER" ? "this team" : "whole agency",
      total: stats.total,
      agents: stats.agents.map(({ id: _id, ...rest }) => rest),
      cards: stats.cards,
      sources: stats.sources,
    };
    await audit(user.id, "ai.ask_data", undefined, undefined, { q: v.question.slice(0, 120) });
    try {
      return { answer: await aiAskData(v.question, data, user.role), ai: true, stats };
    } catch (e) {
      console.error("aiAskData", e);
      return { answer: null, ai: false, stats };
    }
  });
}

export async function coachAction(input: { agentId: string }) {
  return run<{ result: Coach; ai: boolean; me: Record<string, number>; avg: Record<string, number> }>(async () => {
    const user = await actionUser();
    const v = z.object({ agentId: z.string().min(1).max(40) }).parse(input);
    const ids = await visibleUserIds(user);
    if (ids && !ids.includes(v.agentId)) throw new Error("You can't view this agent's data");
    const since = new Date(Date.now() - 30 * 86400000);
    const agentsAll = await db.user.findMany({ where: { active: true, role: "AGENT" }, select: { id: true } });
    const stats = await performanceStats(agentsAll.map((a) => a.id).concat(v.agentId), since);
    const row = stats.agents.find((a) => a.id === v.agentId);
    const me = row
      ? { calls: row.calls, connected: row.connected, linksSent: row.linksSent, applied: row.applied, approved: row.approved, rejected: row.rejected, earning: row.earning }
      : { calls: 0, connected: 0, linksSent: 0, applied: 0, approved: 0, rejected: 0, earning: 0 };
    const avg = teamAverage(stats.agents.filter((a) => agentsAll.some((x) => x.id === a.id)));
    if (!aiEnabled()) return { result: fallbackCoach(me, avg), ai: false, me, avg };
    aiGuard(user);
    try {
      return { result: await aiCoach(me, avg), ai: true, me, avg };
    } catch (e) {
      console.error("aiCoach", e);
      return { result: fallbackCoach(me, avg), ai: false, me, avg };
    }
  });
}
