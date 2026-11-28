import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { leadScope, visibleUserIds } from "@/lib/access";
import { istStartOfDay, istStartOfMonth, monthKey } from "@/lib/format";

const CLOSED = ["APPROVED", "REJECTED", "NOT_INTERESTED"];

function istDayKey(d: Date) {
  return new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
}

export async function agentDashboard(user: CurrentUser) {
  const today = istStartOfDay();
  const month = istStartOfMonth();
  const mk = monthKey();
  const [calls, connected, links, approvals, earning, target, overdue, hotLeads, dueToday] = await Promise.all([
    db.activity.count({ where: { userId: user.id, type: "CALL", createdAt: { gte: today } } }),
    db.activity.count({ where: { userId: user.id, type: "CALL", outcome: "CONNECTED", createdAt: { gte: today } } }),
    db.sale.count({ where: { userId: user.id, sentAt: { gte: today } } }),
    db.sale.count({ where: { userId: user.id, status: "APPROVED", decidedAt: { gte: month } } }),
    db.sale.aggregate({ where: { userId: user.id, status: "APPROVED", decidedAt: { gte: month } }, _sum: { agentPayout: true } }),
    db.target.findUnique({ where: { userId_month: { userId: user.id, month: mk } } }),
    db.lead.count({ where: { assignedToId: user.id, nextFollowUpAt: { lt: new Date() }, status: { notIn: CLOSED } } }),
    db.lead.findMany({
      where: { assignedToId: user.id, scoreLabel: "HOT", status: { notIn: CLOSED }, dnc: false },
      orderBy: [{ score: "desc" }, { createdAt: "desc" }],
      take: 5,
      select: { id: true, name: true, city: true, status: true, score: true, scoreLabel: true, scoreReason: true, nextFollowUpAt: true },
    }),
    db.lead.count({
      where: { assignedToId: user.id, nextFollowUpAt: { gte: new Date(), lt: new Date(today.getTime() + 86400000) }, status: { notIn: CLOSED } },
    }),
  ]);
  return {
    calls,
    connected,
    links,
    approvals,
    earning: earning._sum.agentPayout ?? 0,
    callTarget: target?.callsPerDay ?? 60,
    salesTarget: target?.sales ?? 20,
    overdue,
    dueToday,
    hotLeads,
  };
}

export async function teamDashboard(user: CurrentUser) {
  const ids = await visibleUserIds(user);
  const uf = ids ? { userId: { in: ids } } : {};
  const scope = await leadScope(user);
  const today = istStartOfDay();
  const month = istStartOfMonth();
  const since14 = new Date(today.getTime() - 13 * 86400000);
  const mk = monthKey();

  const [
    callsToday,
    connectedToday,
    linksToday,
    approvalsMonth,
    earningMonth,
    linksMonth,
    trendCalls,
    trendLinks,
    trendApprovals,
    statusGroups,
    cardGroups,
    agentGroups,
    sourceAll,
    sourceApproved,
    targets,
  ] = await Promise.all([
    db.activity.count({ where: { ...uf, type: "CALL", createdAt: { gte: today } } }),
    db.activity.count({ where: { ...uf, type: "CALL", outcome: "CONNECTED", createdAt: { gte: today } } }),
    db.sale.count({ where: { ...uf, sentAt: { gte: today } } }),
    db.sale.count({ where: { ...uf, status: "APPROVED", decidedAt: { gte: month } } }),
    db.sale.aggregate({ where: { ...uf, status: "APPROVED", decidedAt: { gte: month } }, _sum: { earning: true, agentPayout: true } }),
    db.sale.count({ where: { ...uf, sentAt: { gte: month } } }),
    db.activity.findMany({ where: { ...uf, type: "CALL", createdAt: { gte: since14 } }, select: { createdAt: true } }),
    db.sale.findMany({ where: { ...uf, sentAt: { gte: since14 } }, select: { sentAt: true } }),
    db.sale.findMany({ where: { ...uf, status: "APPROVED", decidedAt: { gte: since14 } }, select: { decidedAt: true } }),
    db.lead.groupBy({ by: ["status"], where: scope, _count: { _all: true } }),
    db.sale.groupBy({ by: ["productId"], where: { ...uf, status: "APPROVED", decidedAt: { gte: month } }, _count: { _all: true }, _sum: { earning: true } }),
    db.sale.groupBy({ by: ["userId"], where: { ...uf, status: "APPROVED", decidedAt: { gte: month } }, _count: { _all: true }, _sum: { earning: true, agentPayout: true } }),
    db.lead.groupBy({ by: ["source"], where: scope, _count: { _all: true } }),
    db.lead.groupBy({ by: ["source"], where: { AND: [scope, { status: "APPROVED" }] }, _count: { _all: true } }),
    db.target.findMany({ where: { month: mk, ...(ids ? { userId: { in: ids } } : {}) }, select: { callsPerDay: true, userId: true } }),
  ]);

  // 14-day trend buckets
  const days: { key: string; label: string; calls: number; links: number; approvals: number }[] = [];
  for (let i = 0; i < 14; i++) {
    const d = new Date(since14.getTime() + i * 86400000 + 6 * 3600000);
    days.push({
      key: istDayKey(d),
      label: new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(d),
      calls: 0,
      links: 0,
      approvals: 0,
    });
  }
  const idx = new Map(days.map((d, i) => [d.key, i]));
  for (const a of trendCalls) { const i = idx.get(istDayKey(a.createdAt)); if (i != null) days[i].calls++; }
  for (const s of trendLinks) { const i = idx.get(istDayKey(s.sentAt)); if (i != null) days[i].links++; }
  for (const s of trendApprovals) { if (!s.decidedAt) continue; const i = idx.get(istDayKey(s.decidedAt)); if (i != null) days[i].approvals++; }

  // Funnel from lead statuses (cumulative stages)
  const sc = Object.fromEntries(statusGroups.map((g) => [g.status, g._count._all])) as Record<string, number>;
  const c = (...k: string[]) => k.reduce((n, s) => n + (sc[s] ?? 0), 0);
  const total = Object.values(sc).reduce((a, b) => a + b, 0);
  const funnel = [
    { stage: "Leads", value: total },
    { stage: "Contacted", value: total - c("NEW") },
    { stage: "Interested", value: c("INTERESTED", "LINK_SENT", "APPLIED", "APPROVED", "REJECTED") },
    { stage: "Link sent", value: c("LINK_SENT", "APPLIED", "APPROVED", "REJECTED") },
    { stage: "Applied", value: c("APPLIED", "APPROVED", "REJECTED") },
    { stage: "Approved", value: c("APPROVED") },
  ];

  const [products, users] = await Promise.all([
    db.product.findMany({ where: { id: { in: cardGroups.map((g) => g.productId) } }, select: { id: true, name: true, bank: true } }),
    db.user.findMany({ where: { id: { in: agentGroups.map((g) => g.userId) } }, select: { id: true, name: true } }),
  ]);
  const pName = new Map(products.map((p) => [p.id, `${p.bank} ${p.name}`]));
  const uName = new Map(users.map((u) => [u.id, u.name]));

  const topCards = cardGroups
    .map((g) => ({ name: pName.get(g.productId) ?? "—", approvals: g._count._all, earning: g._sum.earning ?? 0 }))
    .sort((a, b) => b.earning - a.earning)
    .slice(0, 6);

  const leaderboard = agentGroups
    .map((g) => ({ id: g.userId, name: uName.get(g.userId) ?? "—", approvals: g._count._all, earning: g._sum.earning ?? 0 }))
    .sort((a, b) => b.earning - a.earning || b.approvals - a.approvals)
    .slice(0, 5);

  const approvedBySource = new Map(sourceApproved.map((g) => [g.source ?? "Other", g._count._all]));
  const sources = sourceAll
    .map((g) => {
      const name = g.source ?? "Other";
      const leads = g._count._all;
      const approved = approvedBySource.get(name) ?? 0;
      return { name, leads, approved, rate: leads ? Math.round((approved / leads) * 1000) / 10 : 0 };
    })
    .sort((a, b) => b.leads - a.leads);

  const callTarget = targets.reduce((n, t) => n + t.callsPerDay, 0);

  return {
    callsToday,
    connectedToday,
    linksToday,
    approvalsMonth,
    earningMonth: earningMonth._sum.earning ?? 0,
    payoutMonth: earningMonth._sum.agentPayout ?? 0,
    conversion: linksMonth ? Math.round((approvalsMonth / linksMonth) * 1000) / 10 : 0,
    linksMonth,
    callTarget,
    trend: days.map(({ label, calls, links, approvals }) => ({ label, calls, links, approvals })),
    funnel,
    topCards,
    leaderboard,
    sources,
  };
}
