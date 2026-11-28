import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { BadgeIndianRupee, FileUp, Send, FileCheck2, CheckCircle2, Percent } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { saleScope, visibleUserIds } from "@/lib/access";
import { SALE_STATUSES, SALE_STATUS_LABEL, SALE_STATUS_TONE, type SaleStatus } from "@/lib/constants";
import { formatDate, formatINR, formatNum, monthKey, monthRange } from "@/lib/format";
import { funnelStats, recentMonths, validMonth } from "@/lib/earnings";
import { PageHeader, Stat, EmptyState, Table, Avatar } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { SalesFilters } from "./filters";
import { SaleStatusControl } from "./sale-status";

export const metadata = { title: "Sales" };

const PAGE_SIZE = 50;

export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; product?: string; agent?: string; month?: string; q?: string; page?: string }>;
}) {
  const user = await requireUser();
  const sp = await searchParams;
  const scope = await saleScope(user);
  const ids = await visibleUserIds(user);
  const manager = user.role !== "AGENT";
  const months = recentMonths(6);

  const where: Prisma.SaleWhereInput[] = [scope];
  if (sp.status && (SALE_STATUSES as readonly string[]).includes(sp.status)) where.push({ status: sp.status });
  if (sp.product) where.push({ productId: sp.product.slice(0, 64) });
  if (manager && sp.agent) where.push({ userId: sp.agent.slice(0, 64) });
  if (sp.month) {
    const m = validMonth(sp.month, monthKey());
    const { start, end } = monthRange(m);
    where.push({ sentAt: { gte: start, lt: end } });
  }
  const q = sp.q?.trim().slice(0, 80);
  if (q) where.push({ OR: [{ reference: { contains: q } }, { lead: { name: { contains: q } } }] });

  const page = Math.max(1, Number(sp.page) || 1);
  const { start: mStart, end: mEnd } = monthRange(monthKey());

  const [sales, total, products, agents, stats] = await Promise.all([
    db.sale.findMany({
      where: { AND: where },
      include: {
        lead: { select: { id: true, name: true, city: true } },
        product: { select: { name: true, bank: true, commission: true } },
        user: { select: { name: true } },
      },
      orderBy: { sentAt: "desc" },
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
  const canEditEarning = manager;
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
        <Stat label="Links sent" value={formatNum(stats.linksSent)} sub="this month" icon={Send} tone="warning" />
        <Stat label="Applied" value={formatNum(stats.applied)} sub="this month" icon={FileCheck2} tone="info" />
        <Stat label="Approved" value={formatNum(stats.approved)} sub="this month" icon={CheckCircle2} tone="success" />
        <Stat label="Approval rate" value={`${approvalRate}%`} sub="of decided sales" icon={Percent} tone="info" />
        <div className="col-span-2 lg:col-span-1">
          <Stat
            label={manager ? "GroMo earnings" : "Your earnings"}
            value={formatINR(manager ? stats.earning : stats.agentPayout)}
            sub="this month"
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

      <Card>
        {sales.length === 0 ? (
          <EmptyState
            icon={BadgeIndianRupee}
            title="No sales found"
            description="Send a GroMo link from a lead page and it will show up here."
            action={<Link href="/leads" className={buttonClass("outline", "sm")}>View leads</Link>}
          />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Card</th>
                    {manager && <th>Agent</th>}
                    <th>Sent</th>
                    <th>Status</th>
                    <th className="text-right">Earnings</th>
                    <th>Update</th>
                  </tr>
                </thead>
                <tbody>
                  {sales.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <Link href={`/leads/${s.lead.id}`} className="font-medium text-fg hover:text-primary">{s.lead.name}</Link>
                        <p className="text-xs text-fg-subtle">
                          {s.lead.city ?? "—"}
                          {s.reference && <> · <span className="font-mono">{s.reference}</span></>}
                          {s.source === "REPORT" && <> · GroMo report</>}
                        </p>
                      </td>
                      <td>
                        <p className="text-fg">{s.product.name}</p>
                        <p className="text-xs text-fg-subtle">{s.product.bank}</p>
                      </td>
                      {manager && (
                        <td>
                          <span className="flex items-center gap-2"><Avatar name={s.user.name} className="h-6 w-6 text-[10px]" /> {s.user.name}</span>
                        </td>
                      )}
                      <td className="tnum whitespace-nowrap text-fg-muted">{formatDate(s.sentAt)}</td>
                      <td><Badge tone={SALE_STATUS_TONE[s.status as SaleStatus]} dot>{SALE_STATUS_LABEL[s.status as SaleStatus]}</Badge></td>
                      <td className="tnum text-right font-medium">
                        {s.status === "APPROVED" ? formatINR(manager ? s.earning : s.agentPayout) : <span className="text-fg-subtle">—</span>}
                      </td>
                      <td>
                        <SaleStatusControl saleId={s.id} status={s.status as SaleStatus} earning={s.earning} commission={s.product.commission} canEditEarning={canEditEarning} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <ul className="divide-y divide-border md:hidden">
              {sales.map((s) => (
                <li key={s.id} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/leads/${s.lead.id}`} className="font-medium text-fg">{s.lead.name}</Link>
                      <p className="truncate text-xs text-fg-subtle">
                        {s.product.bank} {s.product.name} · {formatDate(s.sentAt)}
                        {manager && <> · {s.user.name}</>}
                      </p>
                    </div>
                    <div className="text-right">
                      <Badge tone={SALE_STATUS_TONE[s.status as SaleStatus]} dot>{SALE_STATUS_LABEL[s.status as SaleStatus]}</Badge>
                      {s.status === "APPROVED" && <p className="tnum mt-1 text-sm font-semibold text-success">{formatINR(manager ? s.earning : s.agentPayout)}</p>}
                    </div>
                  </div>
                  <SaleStatusControl saleId={s.id} status={s.status as SaleStatus} earning={s.earning} commission={s.product.commission} canEditEarning={canEditEarning} />
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {pages > 1 && (
        <nav className="mt-4 flex items-center justify-between text-sm text-fg-muted" aria-label="Pagination">
          <span className="tnum">{formatNum(total)} sales · page {page}/{pages}</span>
          <div className="flex gap-2">
            {page > 1 && <Link href={qs(page - 1)} className={buttonClass("outline", "sm")}>Previous</Link>}
            {page < pages && <Link href={qs(page + 1)} className={buttonClass("outline", "sm")}>Next</Link>}
          </div>
        </nav>
      )}
    </div>
  );
}
