import "server-only";
import { db } from "@/lib/db";

export type Funnel = { calls: number; connected: number; linksSent: number; applied: number; approved: number; rejected: number; earning: number };

const empty = (): Funnel => ({ calls: 0, connected: 0, linksSent: 0, applied: 0, approved: 0, rejected: 0, earning: 0 });

/** Aggregated, PII-free performance data for the given users (null = all) since a date. */
export async function performanceStats(userIds: string[] | null, since: Date) {
  const uf = userIds ? { userId: { in: userIds } } : {};
  const [calls, connected, sales, users, products] = await Promise.all([
    db.activity.groupBy({ by: ["userId"], where: { ...uf, type: "CALL", createdAt: { gte: since } }, _count: { _all: true } }),
    db.activity.groupBy({ by: ["userId"], where: { ...uf, type: "CALL", outcome: "CONNECTED", createdAt: { gte: since } }, _count: { _all: true } }),
    db.sale.findMany({
      where: { ...uf, sentAt: { gte: since } },
      select: { userId: true, productId: true, status: true, earning: true, lead: { select: { source: true } } },
    }),
    db.user.findMany({ where: { active: true, ...(userIds ? { id: { in: userIds } } : {}) }, select: { id: true, name: true, role: true } }),
    db.product.findMany({ select: { id: true, name: true, bank: true } }),
  ]);
  const byAgent = new Map<string, Funnel>();
  const get = (id: string) => byAgent.get(id) ?? (byAgent.set(id, empty()), byAgent.get(id)!);
  for (const c of calls) get(c.userId).calls = c._count._all;
  for (const c of connected) get(c.userId).connected = c._count._all;
  const byCard = new Map<string, { linksSent: number; approved: number; rejected: number; earning: number }>();
  const bySource = new Map<string, { linksSent: number; approved: number }>();
  for (const s of sales) {
    const f = get(s.userId);
    f.linksSent++;
    if (s.status === "APPLIED" || s.status === "APPROVED" || s.status === "REJECTED") f.applied++;
    if (s.status === "APPROVED") { f.approved++; f.earning += s.earning; }
    if (s.status === "REJECTED") f.rejected++;
    const c = byCard.get(s.productId) ?? { linksSent: 0, approved: 0, rejected: 0, earning: 0 };
    c.linksSent++;
    if (s.status === "APPROVED") { c.approved++; c.earning += s.earning; }
    if (s.status === "REJECTED") c.rejected++;
    byCard.set(s.productId, c);
    const src = s.lead.source ?? "Other";
    const so = bySource.get(src) ?? { linksSent: 0, approved: 0 };
    so.linksSent++;
    if (s.status === "APPROVED") so.approved++;
    bySource.set(src, so);
  }
  const uName = new Map(users.map((u) => [u.id, u.name]));
  const pName = new Map(products.map((p) => [p.id, `${p.bank} ${p.name}`]));
  const agents = [...byAgent.entries()]
    .filter(([id]) => uName.has(id))
    .map(([id, f]) => ({ id, agent: uName.get(id)!, ...f }))
    .sort((a, b) => b.earning - a.earning);
  const total = agents.reduce((t, a) => {
    (Object.keys(t) as (keyof Funnel)[]).forEach((k) => (t[k] += a[k]));
    return t;
  }, empty());
  return {
    agents,
    total,
    cards: [...byCard.entries()].map(([id, c]) => ({ card: pName.get(id) ?? "—", ...c })).sort((a, b) => b.earning - a.earning),
    sources: [...bySource.entries()].map(([source, s]) => ({ source, ...s })),
  };
}

export function teamAverage(agents: Funnel[]): Funnel {
  const n = Math.max(1, agents.length);
  const t = empty();
  for (const a of agents) (Object.keys(t) as (keyof Funnel)[]).forEach((k) => (t[k] += a[k]));
  (Object.keys(t) as (keyof Funnel)[]).forEach((k) => (t[k] = Math.round(t[k] / n)));
  return t;
}
