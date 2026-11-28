import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { BadgeIndianRupee, FileUp, Send, FileCheck2, CheckCircle2, Percent } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { saleScope, visibleUserIds } from "@/lib/access";
import { SALE_STATUSES, type SaleStatus } from "@/lib/constants";
import { formatINR, formatNum, monthKey, monthLabel, monthRange, plural } from "@/lib/format";
import { shareFor } from "@/lib/sales-core";
import { funnelStats, recentMonths, validMonth } from "@/lib/earnings";
import { PageHeader, Stat, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button";
import { SalesFilters } from "./filters";
import { SalesList, type SaleRowView } from "./sales-list";

export const metadata = { title: "Sales" };

const PAGE_SIZE = 50;

export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; product?: string; agent?: string; month?: string; q?: string; page?: string }>;
}) {
  const user = await requireUser();
  const sp = await searchParams;
  const [scope, ids] = await Promise.all([saleScope(user), visibleUserIds(user)]);
  const manager = user.role !== "AGENT";
  const months = recentMonths(6);

  const where: Prisma.SaleWhereInput[] = [scope];
  if (sp.status && (SALE_STATUSES as readonly string[]).includes(sp.status)) where.push({ status: sp.status });
  if (sp.product) where.push({ productId: sp.product.slice(0, 64) });
  if (manager && sp.agent) where.push({ userId: sp.agent.slice(0, 64) });
  if (sp.month) {
    const m = validMonth(sp.month, monthKey());
    const { start, end } = monthRange(m);
    // One date rule across the app: links by the date they were sent, decisions by the decision date.
    const byDecision = sp.status === "APPROVED" || sp.status === "REJECTED";
    where.push(byDecision ? { decidedAt: { gte: start, lt: end } } : { sentAt: { gte: start, lt: end } });
  }
  const q = sp.q?.trim().slice(0, 80);
  if (q) where.push({ OR: [{ reference: { contains: q, mode: "insensitive" } }, { lead: { name: { contains: q, mode: "insensitive" } } }] });

  const page = Math.max(1, Number(sp.page) || 1);
  const tileMonth = validMonth(sp.month, monthKey());
  const tileLabel = tileMonth === monthKey() ? "this month" : monthLabel(tileMonth);
  const { start: mStart, end: mEnd } = monthRange(tileMonth);

  const [sales, total, products, agents, stats] = await Promise.all([
    db.sale.findMany({
      where: { AND: where },
      include: {
        lead: { select: { id: true, name: true, city: true } },
        product: { select: { name: true, bank: true, commission: true } },
        user: { select: { name: true, role: true, payoutShare: true } },
      },
      orderBy: [{ sentAt: "desc" }, { id: "asc" }],
      take: PAGE_SIZE,
      skip: (page - 1) * PAGE_SIZE,
    }),
    db.sale.count({ where: { AND: where } }),
    db.product.findMany({ select: { id: true, name: true, bank: true }, orderBy: [{ bank: "asc" }, { name: "asc" }] }),
    manager
      ? db.user.findMany({ where: { role: { in: ["AGENT", "TEAM_LEADER"] }, ...(ids ? { id: { in: ids } } : {}) }, select: { id: true, name: true }, orderBy: { name: "asc" } })
      : Promise.resolve(null),
    funnelStats(ids, mStart, mEnd),
  ]);

  const approvalRate = stats.approved + stats.rejected > 0 ? Math.round((stats.approved / (stats.approved + stats.rejected)) * 100) : 0;
  const rows: SaleRowView[] = sales.map((s) => ({
    id: s.id,
    leadId: s.lead.id,
    leadName: s.lead.name,
    city: s.lead.city,
    card: s.product.name,
    bank: s.product.bank,
    agent: s.user.name,
    own: s.userId === user.id,
    sharePercent: shareFor(s.user),
    status: s.status as SaleStatus,
    earning: s.earning,
    agentPayout: s.agentPayout,
    commission: s.product.commission,
    reference: s.reference,
    source: s.source,
    sentAt: s.sentAt.toISOString(),
    decidedAt: s.decidedAt ? s.decidedAt.toISOString() : null,
  }));
  const pages = Math.ceil(total / PAGE_SIZE);
  const qs = (p: number) => {
    const u = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]);
    u.set("page", String(p));
    return `?${u.toString()}`;
  };

  return (
    <div className="animate-in">
      <PageHeader
        title="Sales"
        description="Every GroMo link you sent: who got it, what happened and what it earned"
        actions={
          user.role === "ADMIN" && (
            <Link href="/sales/import" className={buttonClass("primary", "md")}>
              <FileUp className="h-4 w-4" aria-hidden /> Import GroMo report
            </Link>
          )
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Links sent" value={formatNum(stats.linksSent)} sub={`sent in ${tileLabel}`} icon={Send} tone="warning" />
        <Stat label="Applied" value={formatNum(stats.applied)} sub={`applied in ${tileLabel}`} icon={FileCheck2} tone="info" />
        <Stat label="Approved" value={formatNum(stats.approved)} sub={`decided in ${tileLabel}`} icon={CheckCircle2} tone="success" />
        <Stat label="Approval rate" value={`${approvalRate}%`} sub="of decided sales" icon={Percent} tone="info" />
        <div className="col-span-2 lg:col-span-1">
          <Stat
            label={manager ? "GroMo earnings" : "Your earnings"}
            value={formatINR(manager ? stats.earning : stats.agentPayout)}
            sub={`approved in ${tileLabel}`}
            icon={BadgeIndianRupee}
            tone="primary"
          />
        </div>
      </div>

      <div className="mb-4">
        <SalesFilters
          products={products.map((p) => ({ id: p.id, label: `${p.bank} ${p.name}` }))}
          agents={agents}
          months={months}
        />
      </div>

      <p className="mb-2 text-xs text-fg-muted">
        The month filter uses the date the link was sent. With status Approved or Rejected it uses the decision date, the same as Earnings.
      </p>
      <Card>
        {sales.length === 0 ? (
          <EmptyState
            icon={BadgeIndianRupee}
            title="No sales found"
            description="Send a GroMo link from a lead page and it will show up here."
            action={<Link href="/leads" className={buttonClass("outline", "sm")}>View leads</Link>}
          />
        ) : (
          <SalesList rows={rows} viewer={{ role: user.role }} />
        )}
      </Card>

      {pages > 1 && (
        <nav className="mt-4 flex items-center justify-between text-sm text-fg-muted" aria-label="Pagination">
          <span className="tnum">{plural(total, "sale")} · page {page} of {pages}</span>
          <div className="flex gap-2">
            {page > 1 && <Link href={qs(page - 1)} className={buttonClass("outline", "sm")}>Previous</Link>}
            {page < pages && <Link href={qs(page + 1)} className={buttonClass("outline", "sm")}>Next</Link>}
          </div>
        </nav>
      )}
    </div>
  );
}
