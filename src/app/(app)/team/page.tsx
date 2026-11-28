import { UserCog } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { istStartOfMonth, monthKey, monthLabel } from "@/lib/format";
import type { Role } from "@/lib/constants";
import { TeamClient, type TeamRow } from "./team-client";

export const metadata = { title: "Team" };

export default async function TeamPage() {
  const user = await requireUser(["ADMIN", "TEAM_LEADER"]);
  const month = monthKey();
  const where = user.role === "ADMIN" ? {} : { OR: [{ id: user.id }, { leaderId: user.id }] };
  const users = await db.user.findMany({
    where,
    orderBy: [{ active: "desc" }, { role: "asc" }, { name: "asc" }],
    include: {
      leader: { select: { name: true } },
      targets: { where: { month } },
    },
  });
  const approvals = await db.sale.groupBy({
    by: ["userId"],
    where: { status: "APPROVED", decidedAt: { gte: istStartOfMonth() }, userId: { in: users.map((u) => u.id) } },
    _count: { _all: true },
    _sum: { earning: true },
  });
  const apMap = new Map(approvals.map((a) => [a.userId, a]));
  const leaders = await db.user.findMany({ where: { role: "TEAM_LEADER", active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const now = new Date();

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
    locked: !!u.lockedUntil && u.lockedUntil > now,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    approvals: apMap.get(u.id)?._count._all ?? 0,
    earning: apMap.get(u.id)?._sum.earning ?? 0,
    target: u.targets[0] ? { callsPerDay: u.targets[0].callsPerDay, sales: u.targets[0].sales, earning: u.targets[0].earning } : null,
    canEditTarget: user.role === "ADMIN" || u.leaderId === user.id,
  }));

  return (
    <>
      <PageHeader
        title="Team"
        description={`${rows.filter((r) => r.active).length} active members · Targets for ${monthLabel(month)}`}
      />
      {rows.length === 0 ? (
        <Card><EmptyState icon={UserCog} title="Abhi team mein koi nahi" description="Naya member jodne ke liye 'Naya user' dabayein." /></Card>
      ) : (
        <TeamClient rows={rows} leaders={leaders} isAdmin={user.role === "ADMIN"} meId={user.id} />
      )}
    </>
  );
}
