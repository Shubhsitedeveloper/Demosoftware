import "server-only";
import { targetFor, targetsFor } from "@/lib/earnings";
import { db } from "@/lib/db";
import { matchCards, type CardMatch } from "@/lib/eligibility";
import type { CurrentUser } from "@/lib/auth";
import { leadScope } from "@/lib/access";
import { istStartOfDay, monthKey } from "@/lib/format";
import { CLOSED_LEAD_STATUSES } from "@/lib/constants";
import { queueBucket, RECENT_CONTACT_MS } from "@/lib/lead-rules";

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

const CLOSED: string[] = CLOSED_LEAD_STATUSES;

/**
 * Power-dialer queue for the user's own leads: due follow-ups, then hot/warm
 * leads, then new leads, then the rest. A lead with a follow-up scheduled for
 * later is never served early. The rule lives in `queueBucket` (unit-tested);
 * the queries below mirror it and the final filter guarantees it.
 */
export async function callingQueue(userId: string, exclude: string[] = [], take = 1) {
  const now = new Date();
  const recent = new Date(now.getTime() - RECENT_CONTACT_MS);
  const base = { assignedToId: userId, dnc: false, status: { notIn: CLOSED } };
  const notRecent = { OR: [{ lastContactAt: null }, { lastContactAt: { lt: recent } }] };
  const unscheduled = { nextFollowUpAt: null };
  const got: Awaited<ReturnType<typeof db.lead.findMany>> = [];
  const skip = () => [...exclude, ...got.map((l) => l.id)];
  const pull = async (where: object, orderBy: object[]) => {
    if (got.length >= take) return;
    const rows = await db.lead.findMany({ where: { ...base, id: { notIn: skip() }, ...where }, orderBy: [...orderBy, { id: "asc" }], take: take - got.length });
    got.push(...rows.filter((l) => queueBucket(l, now) !== null));
  };
  await pull({ nextFollowUpAt: { lte: now } }, [{ nextFollowUpAt: "asc" }]);
  await pull({ ...unscheduled, scoreLabel: { in: ["HOT", "WARM"] }, status: { notIn: [...CLOSED, "NEW"] }, AND: [notRecent] }, [{ score: { sort: "desc", nulls: "last" } }]);
  await pull({ ...unscheduled, status: "NEW", AND: [notRecent] }, [{ score: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }]);
  await pull({ ...unscheduled, AND: [notRecent] }, [{ score: { sort: "desc", nulls: "last" } }]);
  return got;
}

export async function queueCount(userId: string) {
  const now = new Date();
  const recent = new Date(now.getTime() - RECENT_CONTACT_MS);
  return db.lead.count({
    where: {
      assignedToId: userId,
      dnc: false,
      status: { notIn: CLOSED },
      OR: [
        { nextFollowUpAt: { lte: now } },
        { nextFollowUpAt: null, OR: [{ lastContactAt: null }, { lastContactAt: { lt: recent } }] },
      ],
    },
  });
}

/** Cards the user can send a link for, and the link templates, for the Send-link dialog. */
export async function sendLinkOptions(linkOwnerId: string) {
  const [products, links, templates] = await Promise.all([
    db.product.findMany({ where: { active: true }, orderBy: [{ bank: "asc" }, { name: "asc" }], select: { id: true, name: true, bank: true, defaultLink: true } }),
    db.productLink.findMany({ where: { userId: linkOwnerId }, select: { productId: true } }),
    db.template.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, name: true, body: true } }),
  ]);
  const linked = new Set(links.map((l) => l.productId));
  return {
    products: products.filter((p) => linked.has(p.id) || p.defaultLink).map((p) => ({ id: p.id, label: `${p.bank} ${p.name}`, hasLink: linked.has(p.id) })),
    templates: templates.filter((t) => t.body.includes("{link}")).map((t) => ({ id: t.id, name: t.name })),
  };
}

export async function todayProgress(userId: string) {
  const start = istStartOfDay();
  const [calls, connected, target] = await Promise.all([
    db.activity.count({ where: { userId, type: "CALL", createdAt: { gte: start } } }),
    db.activity.count({ where: { userId, type: "CALL", outcome: "CONNECTED", createdAt: { gte: start } } }),
    targetFor(userId, monthKey()),
  ]);
  return { calls, connected, target: target?.callsPerDay ?? 60 };
}
