import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

export type Funnel = { calls: number; connected: number; linksSent: number; applied: number; approved: number; rejected: number; earning: number };

const empty = (): Funnel => ({ calls: 0, connected: 0, linksSent: 0, applied: 0, approved: 0, rejected: 0, earning: 0 });

/** Aggregated, PII-free performance data for the given users (null = all) since a date. */
/** `ownShare`: report the agent's own share as "earning" (what an agent actually takes home), not the gross GroMo payout. */
export async function performanceStats(userIds: string[] | null, since: Date, ownShare = false) {
  const uf = userIds ? { userId: { in: userIds } } : {};
  const [calls, connected, sales, sourceRows, users, products] = await Promise.all([
    db.activity.groupBy({ by: ["userId"], where: { ...uf, type: "CALL", createdAt: { gte: since } }, _count: { _all: true } }),
    db.activity.groupBy({ by: ["userId"], where: { ...uf, type: "CALL", outcome: "CONNECTED", createdAt: { gte: since } }, _count: { _all: true } }),
    // Grouped in the database: the result size depends on agents × cards, not on the number of sales.
    db.sale.groupBy({
      by: ["userId", "productId", "status"],
      where: { ...uf, sentAt: { gte: since } },
      _count: { _all: true },
      _sum: { earning: true, agentPayout: true },
    }),
    db.$queryRaw<{ source: string | null; status: string; n: bigint }[]>(Prisma.sql`
      SELECT l."source" AS source, s."status" AS status, COUNT(*) AS n
      FROM "Sale" s JOIN "Lead" l ON l."id" = s."leadId"
      WHERE s."sentAt" >= ${since} ${userIds ? Prisma.sql`AND s."userId" IN (${Prisma.join(userIds.length ? userIds : [""])})` : Prisma.empty}
      GROUP BY l."source", s."status"`),
    db.user.findMany({ where: { ...(userIds ? { id: { in: userIds } } : {}) }, select: { id: true, name: true, role: true } }),
    db.product.findMany({ select: { id: true, name: true, bank: true } }),
  ]);
  const byAgent = new Map<string, Funnel>();
  const get = (id: string) => byAgent.get(id) ?? (byAgent.set(id, empty()), byAgent.get(id)!);
  for (const c of calls) get(c.userId).calls = c._count._all;
  for (const c of connected) get(c.userId).connected = c._count._all;
  const byCard = new Map<string, { linksSent: number; approved: number; rejected: number; earning: number }>();
  const bySource = new Map<string, { linksSent: number; approved: number }>();
  for (const s of sales) {
    const n = s._count._all;
    const earned = (ownShare ? s._sum.agentPayout : s._sum.earning) ?? 0;
    const f = get(s.userId);
    f.linksSent += n;
    if (s.status === "APPLIED" || s.status === "APPROVED" || s.status === "REJECTED") f.applied += n;
    if (s.status === "APPROVED") { f.approved += n; f.earning += earned; }
    if (s.status === "REJECTED") f.rejected += n;
    const c = byCard.get(s.productId) ?? { linksSent: 0, approved: 0, rejected: 0, earning: 0 };
    c.linksSent += n;
    if (s.status === "APPROVED") { c.approved += n; c.earning += earned; }
    if (s.status === "REJECTED") c.rejected += n;
    byCard.set(s.productId, c);
  }
  for (const r of sourceRows) {
    const src = r.source ?? "Other";
    const so = bySource.get(src) ?? { linksSent: 0, approved: 0 };
    so.linksSent += Number(r.n);
    if (r.status === "APPROVED") so.approved += Number(r.n);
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
