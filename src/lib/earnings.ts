import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { monthRange } from "./format";

export type Funnel = {
  calls: number;
  connected: number;
  linksSent: number;
  applied: number;
  approved: number;
  rejected: number;
  earning: number;
  agentPayout: number;
};

const userFilter = (ids: string[] | null) => (ids === null ? {} : { userId: { in: ids } });

/** Funnel numbers for a set of users (null = everyone) in [from, to). */
export async function funnelStats(userIds: string[] | null, from: Date, to: Date): Promise<Funnel> {
  const uf = userFilter(userIds);
  const [calls, connected, linksSent, applied, approvedAgg, rejected] = await Promise.all([
    db.activity.count({ where: { ...uf, type: "CALL", createdAt: { gte: from, lt: to } } }),
    db.activity.count({ where: { ...uf, type: "CALL", outcome: "CONNECTED", createdAt: { gte: from, lt: to } } }),
    db.sale.count({ where: { ...uf, sentAt: { gte: from, lt: to } } }),
    db.sale.count({
      where: { ...uf, OR: [{ appliedAt: { gte: from, lt: to } }, { appliedAt: null, status: "APPLIED", sentAt: { gte: from, lt: to } }] },
    }),
    db.sale.aggregate({
      where: { ...uf, status: "APPROVED", decidedAt: { gte: from, lt: to } },
      _count: true,
      _sum: { earning: true, agentPayout: true },
    }),
    db.sale.count({ where: { ...uf, status: "REJECTED", decidedAt: { gte: from, lt: to } } }),
  ]);
  return {
    calls,
    connected,
    linksSent,
    applied,
    approved: approvedAgg._count,
    rejected,
    earning: approvedAgg._sum.earning ?? 0,
    agentPayout: approvedAgg._sum.agentPayout ?? 0,
  };
}

export type LeaderRow = {
  userId: string;
  name: string;
  role: string;
  calls: number;
  linksSent: number;
  approved: number;
  earning: number;
  agentPayout: number;
  target: { sales: number; earning: number; callsPerDay: number } | null;
};

/** Per-user monthly performance, sorted by earning desc. */
export async function getLeaderboard(monthKey: string, userIds: string[] | null): Promise<LeaderRow[]> {
  const { start, end } = monthRange(monthKey);
  const userWhere: Prisma.UserWhereInput = {
    active: true,
    role: { in: ["AGENT", "TEAM_LEADER"] },
    ...(userIds === null ? {} : { id: { in: userIds } }),
  };
  const users = await db.user.findMany({ where: userWhere, select: { id: true, name: true, role: true } });
  const ids = users.map((u) => u.id);
  const [calls, links, approved, targets] = await Promise.all([
    db.activity.groupBy({ by: ["userId"], where: { userId: { in: ids }, type: "CALL", createdAt: { gte: start, lt: end } }, _count: true }),
    db.sale.groupBy({ by: ["userId"], where: { userId: { in: ids }, sentAt: { gte: start, lt: end } }, _count: true }),
    db.sale.groupBy({
      by: ["userId"],
      where: { userId: { in: ids }, status: "APPROVED", decidedAt: { gte: start, lt: end } },
      _count: true,
      _sum: { earning: true, agentPayout: true },
    }),
    db.target.findMany({ where: { userId: { in: ids }, month: monthKey } }),
  ]);
  const cm = new Map(calls.map((c) => [c.userId, c._count]));
  const lm = new Map(links.map((c) => [c.userId, c._count]));
  const am = new Map(approved.map((c) => [c.userId, c]));
  const tm = new Map(targets.map((t) => [t.userId, t]));
  return users
    .map((u) => {
      const a = am.get(u.id);
      const t = tm.get(u.id);
      return {
        userId: u.id,
        name: u.name,
        role: u.role,
        calls: cm.get(u.id) ?? 0,
        linksSent: lm.get(u.id) ?? 0,
        approved: a?._count ?? 0,
        earning: a?._sum.earning ?? 0,
        agentPayout: a?._sum.agentPayout ?? 0,
        target: t ? { sales: t.sales, earning: t.earning, callsPerDay: t.callsPerDay } : null,
      };
    })
    .sort((x, y) => y.earning - x.earning || y.approved - x.approved || y.calls - x.calls);
}

/** Last n month keys (YYYY-MM) ending with current IST month. */
export function recentMonths(n = 6, from = new Date()): string[] {
  const ist = new Date(from.getTime() + 330 * 60000);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

export function validMonth(m: string | undefined, fallback: string): string {
  return m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : fallback;
}

export type PayoutRow = {
  userId: string;
  name: string;
  role: string;
  payoutShare: number;
  approvals: number;
  gross: number;
  share: number;
  margin: number;
  paid: number;
  due: number;
};

/** Per-agent payout sheet for a month. */
export async function payoutSheet(monthKey: string, userIds: string[] | null): Promise<PayoutRow[]> {
  const { start, end } = monthRange(monthKey);
  const users = await db.user.findMany({
    where: { role: { in: ["AGENT", "TEAM_LEADER"] }, ...(userIds === null ? {} : { id: { in: userIds } }) },
    select: { id: true, name: true, role: true, payoutShare: true, active: true },
    orderBy: { name: "asc" },
  });
  const ids = users.map((u) => u.id);
  const [agg, paid] = await Promise.all([
    db.sale.groupBy({
      by: ["userId"],
      where: { userId: { in: ids }, status: "APPROVED", decidedAt: { gte: start, lt: end } },
      _count: true,
      _sum: { earning: true, agentPayout: true },
    }),
    db.payout.groupBy({ by: ["userId"], where: { userId: { in: ids }, month: monthKey }, _sum: { amount: true } }),
  ]);
  const am = new Map(agg.map((a) => [a.userId, a]));
  const pm = new Map(paid.map((p) => [p.userId, p._sum.amount ?? 0]));
  return users
    .map((u) => {
      const a = am.get(u.id);
      const gross = a?._sum.earning ?? 0;
      const share = a?._sum.agentPayout ?? 0;
      const p = pm.get(u.id) ?? 0;
      return {
        userId: u.id,
        name: u.name,
        role: u.role,
        payoutShare: u.payoutShare,
        approvals: a?._count ?? 0,
        gross,
        share,
        margin: gross - share,
        paid: p,
        due: Math.max(0, share - p),
        active: u.active,
      };
    })
    .filter((r) => r.active || r.approvals > 0 || r.paid > 0)
    .map(({ active: _a, ...r }) => r);
}
