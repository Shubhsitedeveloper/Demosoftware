import "server-only";
import { db } from "@/lib/db";
import { matchCards, type CardMatch } from "@/lib/eligibility";
import type { CurrentUser } from "@/lib/auth";
import { leadScope } from "@/lib/access";
import { istStartOfDay, monthKey } from "@/lib/format";

export type LeadProfile = {
  monthlyIncome: number | null;
  cibil: number | null;
  employment: string | null;
  age: number | null;
  city: string | null;
};

export async function cardMatchesFor(lead: LeadProfile): Promise<CardMatch[]> {
  const products = await db.product.findMany({ where: { active: true, category: "CREDIT_CARD" } });
  return matchCards(lead, products);
}

/** Anonymised profile for the AI: no name, phone or ids. */
export function anonProfile(l: LeadProfile & { existingCards?: number | null }) {
  const band = (n: number | null) =>
    n == null ? "unknown" : n < 15000 ? "<15K" : n < 25000 ? "15-25K" : n < 50000 ? "25-50K" : n < 100000 ? "50K-1L" : "1L+";
  return {
    monthlyIncomeBand: band(l.monthlyIncome),
    monthlyIncome: l.monthlyIncome,
    cibil: l.cibil ?? "unknown",
    employment: l.employment ?? "unknown",
    age: l.age ?? "unknown",
    city: l.city ?? "unknown",
    existingCards: l.existingCards ?? "unknown",
  };
}

export async function scopedLead(user: CurrentUser, id: string) {
  const scope = await leadScope(user);
  return db.lead.findFirst({ where: { AND: [{ id }, scope] } });
}

const CLOSED = ["APPROVED", "REJECTED", "NOT_INTERESTED"];

/** Power-dialer queue for the user's own leads. */
export async function callingQueue(userId: string, exclude: string[] = [], take = 1) {
  const now = new Date();
  const twoHoursAgo = new Date(now.getTime() - 2 * 3600000);
  const base = {
    assignedToId: userId,
    dnc: false,
    status: { notIn: CLOSED },
    id: { notIn: exclude },
  };
  const overdue = await db.lead.findMany({
    where: { ...base, nextFollowUpAt: { lte: now } },
    orderBy: { nextFollowUpAt: "asc" },
    take,
  });
  if (overdue.length >= take) return overdue;
  const fresh = { OR: [{ lastContactAt: null }, { lastContactAt: { lt: twoHoursAgo } }] };
  const ids = overdue.map((l) => l.id);
  const notScheduledLater = { OR: [{ nextFollowUpAt: null }, { nextFollowUpAt: { lte: now } }] };
  const hot = await db.lead.findMany({
    where: { ...base, id: { notIn: [...exclude, ...ids] }, scoreLabel: { in: ["HOT", "WARM"] }, status: { notIn: [...CLOSED, "NEW"] }, AND: [fresh, notScheduledLater] },
    orderBy: { score: "desc" },
    take: take - overdue.length,
  });
  const got = [...overdue, ...hot];
  if (got.length >= take) return got;
  const news = await db.lead.findMany({
    where: { ...base, id: { notIn: [...exclude, ...got.map((l) => l.id)] }, status: "NEW", AND: [fresh] },
    orderBy: { createdAt: "desc" },
    take: take - got.length,
  });
  const got2 = [...got, ...news];
  if (got2.length >= take) return got2;
  // Anything else still open (cold, not scheduled later)
  const rest = await db.lead.findMany({
    where: { ...base, id: { notIn: [...exclude, ...got2.map((l) => l.id)] }, AND: [fresh, notScheduledLater] },
    orderBy: [{ score: "desc" }],
    take: take - got2.length,
  });
  return [...got2, ...rest];
}

export async function queueCount(userId: string) {
  const now = new Date();
  const twoHoursAgo = new Date(now.getTime() - 2 * 3600000);
  return db.lead.count({
    where: {
      assignedToId: userId,
      dnc: false,
      status: { notIn: CLOSED },
      OR: [
        { nextFollowUpAt: { lte: now } },
        { AND: [{ OR: [{ lastContactAt: null }, { lastContactAt: { lt: twoHoursAgo } }] }, { OR: [{ nextFollowUpAt: null }, { nextFollowUpAt: { lte: now } }] }] },
      ],
    },
  });
}

export async function todayProgress(userId: string) {
  const start = istStartOfDay();
  const [calls, connected, target] = await Promise.all([
    db.activity.count({ where: { userId, type: "CALL", createdAt: { gte: start } } }),
    db.activity.count({ where: { userId, type: "CALL", outcome: "CONNECTED", createdAt: { gte: start } } }),
    db.target.findUnique({ where: { userId_month: { userId, month: monthKey() } } }),
  ]);
  return { calls, connected, target: target?.callsPerDay ?? 60 };
}
