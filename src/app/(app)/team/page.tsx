import { UserCog } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { istStartOfMonth, monthKey, monthLabel, plural } from "@/lib/format";
import type { Role } from "@/lib/constants";
import { TeamClient, type TeamRow } from "./team-client";

export const metadata = { title: "Team" };

export default async function TeamPage() {
  const user = await requireUser(["ADMIN", "TEAM_LEADER"]);
  const month = monthKey();
  const where = user.role === "ADMIN" ? {} : { OR: [{ id: user.id }, { leaderId: user.id }] };
  const [users, leaders] = await Promise.all([
    db.user.findMany({
      where,
      orderBy: [{ active: "desc" }, { role: "asc" }, { name: "asc" }],
      include: {
        leader: { select: { name: true } },
        // Latest target up to this month: targets carry forward until changed.
        targets: { where: { month: { lte: month } }, orderBy: { month: "desc" }, take: 1 },
      },
    }),
    db.user.findMany({ where: { role: "TEAM_LEADER", active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const ids = users.map((u) => u.id);
  const [approvals, openLeads] = await Promise.all([
    db.sale.groupBy({
      by: ["userId"],
      where: { status: "APPROVED", decidedAt: { gte: istStartOfMonth() }, userId: { in: ids } },
      _count: { _all: true },
      _sum: { earning: true },
    }),
    db.lead.groupBy({
      by: ["assignedToId"],
      where: { assignedToId: { in: ids }, status: { in: ["NEW", "CALLED", "INTERESTED", "LINK_SENT", "APPLIED"] } },
      _count: { _all: true },
    }),
  ]);
  const apMap = new Map(approvals.map((a) => [a.userId, a]));
  const openMap = new Map(openLeads.map((o) => [o.assignedToId, o._count._all]));

  const rows: TeamRow[] = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role as Role,
    phone: u.phone,
    gromoId: u.gromoId,
    payoutShare: u.payoutShare,
    leaderId: u.leaderId,
    leaderName: u.leader?.name ?? null,
    active: u.active,
    openLeads: openMap.get(u.id) ?? 0,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    mustChangePassword: u.mustChangePassword,
    twoStep: !!u.totpEnabledAt,
    approvals: apMap.get(u.id)?._count._all ?? 0,
    earning: apMap.get(u.id)?._sum.earning ?? 0,
    target: u.targets[0] ? { callsPerDay: u.targets[0].callsPerDay, sales: u.targets[0].sales, earning: u.targets[0].earning, carried: u.targets[0].month !== month } : null,
    canEditTarget: user.role === "ADMIN" || u.leaderId === user.id,
  }));

  return (
    <>
      <PageHeader
        title="Team"
        description={`${plural(rows.filter((r) => r.active).length, "active member")} · Targets for ${monthLabel(month)}`}
      />
      {rows.length === 0 ? (
        <Card><EmptyState icon={UserCog} title="No team members yet" description="Select Add user to create the first member." /></Card>
      ) : (
        <TeamClient rows={rows} leaders={leaders} isAdmin={user.role === "ADMIN"} meId={user.id} />
      )}
    </>
  );
}
