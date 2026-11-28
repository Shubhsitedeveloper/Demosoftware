import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { Download, Plus, Upload, Users } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canExport, canManage, leadScope } from "@/lib/access";
import { displayPhone } from "@/lib/leads";
import { formatNum } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { buttonClass } from "@/components/ui/button";
import { LeadFilters } from "./_list/filters";
import { LeadTable, type LeadRow } from "./_list/lead-table";
import { assignableUsers } from "./_list/queries";
import { buildLeadWhere, type LeadSearch as SP } from "./_list/where";

export const metadata = { title: "Leads" };
const PER_PAGE = 25;

export default async function LeadsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const manage = canManage(user);
  const scope = await leadScope(user);
  const where: Prisma.LeadWhereInput = { AND: [scope, buildLeadWhere(manage ? sp : { ...sp, agent: undefined })] };
  const page = Math.max(1, Math.min(10_000, Number(sp.page) || 1));

  const orderBy: Prisma.LeadOrderByWithRelationInput[] =
    sp.sort === "newest"
      ? [{ createdAt: "desc" }]
      : sp.sort === "followup"
        ? [{ nextFollowUpAt: { sort: "asc", nulls: "last" } }, { score: "desc" }]
        : [{ score: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }];

  const [total, leads, agents] = await Promise.all([
    db.lead.count({ where }),
    db.lead.findMany({
      where,
      orderBy,
      skip: (page - 1) * PER_PAGE,
      take: PER_PAGE,
      include: { assignedTo: { select: { name: true } } },
    }),
    manage ? assignableUsers(user) : Promise.resolve([]),
  ]);

  const now = Date.now();
  const rows: LeadRow[] = leads.map((l) => ({
    id: l.id,
    name: l.name,
    phone: displayPhone(user, l),
    city: l.city,
    income: l.monthlyIncome,
    status: l.status,
    score: l.score,
    scoreLabel: l.scoreLabel,
    agent: l.assignedTo?.name ?? null,
    followUp: l.nextFollowUpAt?.toISOString() ?? null,
    overdue: !!l.nextFollowUpAt && l.nextFollowUpAt.getTime() < now && !["APPROVED", "REJECTED", "NOT_INTERESTED"].includes(l.status),
  }));

  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const qs = (p: number) => {
    const n = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (v && k !== "page") n.set(k, v);
    if (p > 1) n.set("page", String(p));
    const s = n.toString();
    return s ? `/leads?${s}` : "/leads";
  };
  const exportQs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "page") as [string, string][]).toString();

  return (
    <div className="animate-in">
      <PageHeader
        title="Leads"
        description={`${formatNum(total)} leads${user.role === "AGENT" ? " aapke paas" : ""}`}
        actions={
          <>
            {canExport(user) && (
              <a href={`/api/leads/export${exportQs ? `?${exportQs}` : ""}`} className={buttonClass("outline", "md")}>
                <Download className="h-4 w-4" aria-hidden /> Export CSV
              </a>
            )}
            <Link href="/leads/import" className={buttonClass("outline", "md")}>
              <Upload className="h-4 w-4" aria-hidden /> Import
            </Link>
            <Link href="/leads/new" className={buttonClass("primary", "md")}>
              <Plus className="h-4 w-4" aria-hidden /> Add lead
            </Link>
          </>
        }
      />
      <LeadFilters agents={agents} showAgent={manage} />
      {rows.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface">
          <EmptyState
            icon={Users}
            title="Koi lead nahi mili"
            description={sp.q || sp.status || sp.score || sp.agent || sp.source ? "Filters badal kar dekhein." : "Pehla lead add karein ya Excel/CSV se import karein."}
            action={<Link href="/leads/import" className={buttonClass("primary", "md")}><Upload className="h-4 w-4" aria-hidden /> Leads import karein</Link>}
          />
        </div>
      ) : (
        <LeadTable rows={rows} canBulk={manage} agents={agents} />
      )}
      {pages > 1 && (
        <nav className="mt-4 flex items-center justify-between gap-2" aria-label="Pages">
          <p className="tnum text-sm text-fg-muted">Page {page} / {pages}</p>
          <div className="flex gap-2">
            {page > 1 ? <Link href={qs(page - 1)} className={buttonClass("outline", "sm")}>← Pichhla</Link> : <span className={buttonClass("outline", "sm", "pointer-events-none opacity-40")}>← Pichhla</span>}
            {page < pages ? <Link href={qs(page + 1)} className={buttonClass("outline", "sm")}>Agla →</Link> : <span className={buttonClass("outline", "sm", "pointer-events-none opacity-40")}>Agla →</span>}
          </div>
        </nav>
      )}
    </div>
  );
}
