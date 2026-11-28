import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { AlarmClock, CalendarCheck, ChevronRight, MessageCircle, Phone } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManage, leadScope } from "@/lib/access";
import { displayPhone } from "@/lib/leads";
import { LEAD_STATUS_LABEL, LEAD_STATUS_TONE, type LeadStatus } from "@/lib/constants";
import { formatDate, formatTime, istStartOfDay, relativeTime } from "@/lib/format";
import { Badge, ScoreBadge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { cn } from "@/components/ui/cn";

export const metadata = { title: "Follow-ups" };

const CLOSED = ["APPROVED", "REJECTED", "NOT_INTERESTED"];
type Tab = "overdue" | "today" | "upcoming";

export default async function FollowupsPage({ searchParams }: { searchParams: Promise<{ tab?: string; scope?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const tab: Tab = sp.tab === "today" || sp.tab === "upcoming" ? sp.tab : "overdue";
  const manage = canManage(user);
  const team = manage && sp.scope === "team";

  const now = new Date();
  const endOfToday = new Date(istStartOfDay(now).getTime() + 86400000);
  const in7 = new Date(endOfToday.getTime() + 7 * 86400000);
  const ranges: Record<Tab, Prisma.DateTimeNullableFilter> = {
    overdue: { lt: now },
    today: { gte: now, lt: endOfToday },
    upcoming: { gte: endOfToday, lt: in7 },
  };

  const base: Prisma.LeadWhereInput = {
    AND: [team ? await leadScope(user) : { assignedToId: user.id }, { status: { notIn: CLOSED } }, { dnc: false }],
  };
  const where = (t: Tab): Prisma.LeadWhereInput => ({ AND: [base, { nextFollowUpAt: ranges[t] }] });

  const [counts, leads] = await Promise.all([
    Promise.all((["overdue", "today", "upcoming"] as Tab[]).map((t) => db.lead.count({ where: where(t) }))),
    db.lead.findMany({
      where: where(tab),
      orderBy: tab === "overdue" ? [{ score: { sort: "desc", nulls: "last" } }, { nextFollowUpAt: "asc" }] : [{ nextFollowUpAt: "asc" }],
      take: 100,
      include: {
        assignedTo: { select: { name: true } },
        activities: { where: { note: { not: null } }, orderBy: { createdAt: "desc" }, take: 1, select: { note: true } },
      },
    }),
  ]);

  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: "overdue", label: "Overdue", count: counts[0] },
    { key: "today", label: "Today", count: counts[1] },
    { key: "upcoming", label: "Next 7 days", count: counts[2] },
  ];
  const href = (t: Tab, s = team ? "team" : "mine") => `/followups?tab=${t}${s === "team" ? "&scope=team" : ""}`;

  return (
    <div className="animate-in">
      <PageHeader
        title="Follow-ups"
        description={counts[0] > 0 ? `${counts[0]} ${counts[0] === 1 ? "follow-up is" : "follow-ups are"} overdue. Call these first.` : "All follow-ups are on schedule."}
        actions={
          manage && (
            <div className="inline-flex rounded-xl bg-surface-2 p-1" role="tablist" aria-label="Scope">
              <Link href={href(tab, "mine")} role="tab" aria-selected={!team} className={cn("rounded-lg px-3 py-1.5 text-sm", !team ? "bg-surface font-medium text-fg shadow-card" : "text-fg-muted")}>Mine</Link>
              <Link href={href(tab, "team")} role="tab" aria-selected={team} className={cn("rounded-lg px-3 py-1.5 text-sm", team ? "bg-surface font-medium text-fg shadow-card" : "text-fg-muted")}>Team</Link>
            </div>
          )
        }
      />

      <div className="mb-4 flex gap-1 overflow-x-auto border-b border-border" role="tablist" aria-label="Follow-up tabs">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={href(t.key)}
            role="tab"
            aria-selected={tab === t.key}
            className={cn(
              "-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm transition-colors",
              tab === t.key ? "border-primary font-medium text-fg" : "border-transparent text-fg-muted hover:text-fg",
            )}
          >
            {t.label}
            <span className={cn("tnum rounded-full px-1.5 text-xs", t.key === "overdue" && t.count > 0 ? "bg-danger text-white" : "bg-surface-2 text-fg-muted")}>{t.count}</span>
          </Link>
        ))}
      </div>

      {leads.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface">
          <EmptyState
            icon={tab === "overdue" ? CalendarCheck : AlarmClock}
            title={tab === "overdue" ? "No overdue follow-ups" : tab === "today" ? "No follow-ups due today" : "Nothing scheduled for the next 7 days"}
            description={tab === "overdue" ? "You are all caught up. Start calling new leads." : "Open a lead to schedule a follow-up."}
            action={<Link href="/calling" className={buttonClass("primary")}><Phone className="h-4 w-4" aria-hidden /> Start calling</Link>}
          />
        </div>
      ) : (
        <ul className="space-y-2">
          {leads.map((l) => {
            const s = l.status as LeadStatus;
            const overdue = !!l.nextFollowUpAt && l.nextFollowUpAt < now;
            return (
              <li key={l.id} className="rounded-2xl border border-border bg-surface p-4 shadow-card">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <Link href={`/leads/${l.id}`} className="min-w-0 flex-1 active:opacity-70">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-fg">{l.name}</p>
                      <ScoreBadge label={l.scoreLabel} score={l.score} />
                      <Badge tone={LEAD_STATUS_TONE[s] ?? "neutral"}>{LEAD_STATUS_LABEL[s] ?? l.status}</Badge>
                    </div>
                    <p className="tnum mt-0.5 text-xs text-fg-subtle">
                      {displayPhone(user, l)}{l.city ? ` · ${l.city}` : ""}{team && l.assignedTo ? ` · ${l.assignedTo.name}` : ""}
                    </p>
                    {l.nextFollowUpAt && (
                      <p className={cn("tnum mt-1.5 flex items-center gap-1.5 text-sm", overdue ? "font-medium text-danger" : "text-fg-muted")}>
                        <AlarmClock className="h-3.5 w-3.5" aria-hidden />
                        {relativeTime(l.nextFollowUpAt)} · {tab === "upcoming" ? formatDate(l.nextFollowUpAt, true) : formatTime(l.nextFollowUpAt)}
                      </p>
                    )}
                    {l.activities[0]?.note && <p className="mt-1.5 line-clamp-2 text-sm text-fg-muted">“{l.activities[0].note}”</p>}
                  </Link>
                  <div className="flex shrink-0 gap-2">
                    <a href={`/api/leads/${l.id}/dial?via=tel`} className={buttonClass("success", "md", "flex-1 sm:flex-none")} aria-label={`Call ${l.name}`}>
                      <Phone className="h-4 w-4" aria-hidden /> Call
                    </a>
                    <a href={`/api/leads/${l.id}/dial?via=wa`} target="_blank" rel="noopener noreferrer" className={buttonClass("outline", "md", "flex-1 sm:flex-none")} aria-label={`WhatsApp ${l.name}`}>
                      <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp
                    </a>
                    <Link href={`/leads/${l.id}`} className={buttonClass("ghost", "icon", "hidden sm:inline-flex")} aria-label="Open lead">
                      <ChevronRight className="h-4 w-4" aria-hidden />
                    </Link>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
