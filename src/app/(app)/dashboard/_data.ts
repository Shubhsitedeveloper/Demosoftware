import "server-only";
import { targetFor, targetsFor } from "@/lib/earnings";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { leadScope, visibleUserIds } from "@/lib/access";
import { istStartOfDay, istStartOfMonth, monthKey } from "@/lib/format";
import { CLOSED_LEAD_STATUSES } from "@/lib/constants";
import { dailyTrend } from "@/lib/earnings";

const CLOSED: string[] = CLOSED_LEAD_STATUSES;

export async function agentDashboard(user: CurrentUser) {
  const today = istStartOfDay();
  const month = istStartOfMonth();
  const mk = monthKey();
  const [calls, connected, links, approvals, earning, target, overdue, hotLeads, dueToday, activeCards, myLinks] = await Promise.all([
    db.activity.count({ where: { userId: user.id, type: "CALL", createdAt: { gte: today } } }),
    db.activity.count({ where: { userId: user.id, type: "CALL", outcome: "CONNECTED", createdAt: { gte: today } } }),
    db.sale.count({ where: { userId: user.id, sentAt: { gte: today } } }),
    db.sale.count({ where: { userId: user.id, status: "APPROVED", decidedAt: { gte: month } } }),
    db.sale.aggregate({ where: { userId: user.id, status: "APPROVED", decidedAt: { gte: month } }, _sum: { agentPayout: true, earning: true } }),
    targetFor(user.id, mk),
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
    db.product.findMany({ where: { active: true }, select: { id: true, defaultLink: true } }),
    db.productLink.findMany({ where: { userId: user.id, product: { active: true } }, select: { productId: true } }),
  ]);
  const mine = new Set(myLinks.map((l) => l.productId));
  return {
    calls,
    connected,
    links,
    approvals,
    earning: earning._sum.agentPayout ?? 0,
    gross: earning._sum.earning ?? 0,
    cardsWithoutMyLink: activeCards.filter((c) => !mine.has(c.id)).length,
    cardsWithNoLink: activeCards.filter((c) => !mine.has(c.id) && !c.defaultLink).length,
    activeCards: activeCards.length,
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
    trend,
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
    dailyTrend(ids, since14, 14), // grouped by day in the database
    db.lead.groupBy({ by: ["status"], where: scope, _count: { _all: true } }),
    db.sale.groupBy({ by: ["productId"], where: { ...uf, status: "APPROVED", decidedAt: { gte: month } }, _count: { _all: true }, _sum: { earning: true } }),
    db.sale.groupBy({ by: ["userId"], where: { ...uf, status: "APPROVED", decidedAt: { gte: month } }, _count: { _all: true }, _sum: { earning: true, agentPayout: true } }),
    db.lead.groupBy({ by: ["source"], where: scope, _count: { _all: true } }),
    db.lead.groupBy({ by: ["source"], where: { AND: [scope, { status: "APPROVED" }] }, _count: { _all: true } }),
    targetsFor(ids ?? null, mk),
  ]);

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
    marginMonth: (earningMonth._sum.earning ?? 0) - (earningMonth._sum.agentPayout ?? 0),
    conversion: linksMonth ? Math.round((approvalsMonth / linksMonth) * 1000) / 10 : 0,
    linksMonth,
    callTarget,
    trend: trend.map(({ label, calls, links, approvals }) => ({ label, calls, links, approvals })),
    funnel,
    topCards,
    leaderboard,
    sources,
  };
}

export type SetupStep = { key: string; title: string; detail: string; href: string; cta: string; done: boolean };

/** First-run checklist for the admin. Returns null once everything is set up. */
export async function adminSetup(adminId: string): Promise<SetupStep[] | null> {
  const mk = monthKey();
  const [me, cards, cardsNoLink, team, leads, targets] = await Promise.all([
    db.user.findUnique({ where: { id: adminId }, select: { totpEnabledAt: true } }),
    db.product.count({ where: { active: true } }),
    db.product.count({ where: { active: true, OR: [{ defaultLink: null }, { defaultLink: "" }] } }),
    db.user.count({ where: { active: true, role: { in: ["AGENT", "TEAM_LEADER"] } } }),
    db.lead.count(),
    db.target.count({ where: { month: mk } }),
  ]);
  const steps: SetupStep[] = [
    // First: an admin account sees full numbers and exports data, so a password alone is not enough.
    {
      key: "twostep",
      title: "Turn on two-step sign-in",
      detail: me?.totpEnabledAt ? "On for your account." : "Your account can see full phone numbers and export data. Protect it with a code from your phone.",
      href: "/settings#two-step",
      cta: "Set it up",
      done: !!me?.totpEnabledAt,
    },
    {
      key: "cards",
      title: "Add your cards and default GroMo links",
      detail: cards === 0 ? "No active cards yet." : cardsNoLink > 0 ? `${cardsNoLink} of ${cards} active cards have no default link.` : `${cards} cards ready with links.`,
      href: "/cards",
      cta: "Open cards",
      done: cards > 0 && cardsNoLink === 0,
    },
    { key: "team", title: "Add your team", detail: team === 0 ? "No agents yet." : `${team} active team ${team === 1 ? "member" : "members"}.`, href: "/team", cta: "Open team", done: team > 0 },
    { key: "leads", title: "Import your leads", detail: leads === 0 ? "Upload a CSV. Leads are shared out to agents automatically." : `${leads.toLocaleString("en-IN")} leads in the CRM.`, href: "/leads/import", cta: "Import leads", done: leads > 0 },
    { key: "targets", title: "Set this month's targets", detail: targets === 0 ? "No targets for this month yet." : `Targets set for ${targets} ${targets === 1 ? "person" : "people"}.`, href: "/team", cta: "Set targets", done: targets > 0 },
  ];
  return steps.every((s) => s.done) ? null : steps;
}

export type AgentToday = { id: string; name: string; calls: number; connected: number; links: number; overdue: number; target: number | null };

/** What each visible agent has done today (IST), for the team leader's and owner's live view. */
export async function teamToday(user: CurrentUser): Promise<AgentToday[]> {
  const ids = await visibleUserIds(user);
  const today = istStartOfDay();
  const now = new Date();
  const agents = await db.user.findMany({
    // Only people who sell: a team leader is not listed as one of their own agents.
    where: { active: true, role: "AGENT", ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  const aid = agents.map((a) => a.id);
  if (!aid.length) return [];
  const [calls, connected, links, overdue, targets] = await Promise.all([
    db.activity.groupBy({ by: ["userId"], where: { userId: { in: aid }, type: "CALL", createdAt: { gte: today } }, _count: { _all: true } }),
    db.activity.groupBy({ by: ["userId"], where: { userId: { in: aid }, type: "CALL", outcome: "CONNECTED", createdAt: { gte: today } }, _count: { _all: true } }),
    db.sale.groupBy({ by: ["userId"], where: { userId: { in: aid }, sentAt: { gte: today } }, _count: { _all: true } }),
    db.lead.groupBy({ by: ["assignedToId"], where: { assignedToId: { in: aid }, dnc: false, status: { notIn: CLOSED }, nextFollowUpAt: { lte: now } }, _count: { _all: true } }),
    targetsFor(aid, monthKey()),
  ]);
  const m = <T extends { _count: { _all: number } }>(rows: T[], key: (r: T) => string | null) => new Map(rows.map((r) => [key(r) ?? "", r._count._all]));
  const [cm, nm, lm, om] = [m(calls, (r) => r.userId), m(connected, (r) => r.userId), m(links, (r) => r.userId), m(overdue, (r) => r.assignedToId)];
  const tm = new Map(targets.map((t) => [t.userId, t.callsPerDay]));
  return agents
    .map((a) => ({ id: a.id, name: a.name, calls: cm.get(a.id) ?? 0, connected: nm.get(a.id) ?? 0, links: lm.get(a.id) ?? 0, overdue: om.get(a.id) ?? 0, target: tm.get(a.id) ?? null }))
    .sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name));
}
