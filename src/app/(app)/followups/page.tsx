import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { AlarmClock, CalendarCheck, ChevronRight, MessageCircle, Phone, ShieldAlert } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManage, leadScope } from "@/lib/access";
import { displayPhone } from "@/lib/leads";
import { CLOSED_LEAD_STATUSES, LEAD_STATUS_LABEL, LEAD_STATUS_TONE, type LeadStatus } from "@/lib/constants";
import { formatDate, formatTime, istStartOfDay, plural, relativeTime } from "@/lib/format";
import { Badge, ScoreBadge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { cn } from "@/components/ui/cn";

export const metadata = { title: "Follow-ups" };

const CLOSED: string[] = CLOSED_LEAD_STATUSES;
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
      orderBy: tab === "overdue" ? [{ score: { sort: "desc", nulls: "last" } }, { nextFollowUpAt: "asc" }, { id: "asc" }] : [{ nextFollowUpAt: "asc" }, { id: "asc" }],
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
        description={counts[0] > 0 ? `${plural(counts[0], "follow-up is", "follow-ups are")} overdue. Call these first.` : "All follow-ups are on schedule."}
        actions={
          manage && (
            <nav className="inline-flex rounded-xl bg-surface-2 p-1" aria-label="Whose follow-ups">
              <Link href={href(tab, "mine")} aria-current={!team ? "page" : undefined} className={cn("inline-flex min-h-11 items-center rounded-lg px-4 text-sm md:min-h-9", !team ? "bg-surface font-medium text-fg shadow-card" : "text-fg-muted hover:text-fg")}>Mine</Link>
              <Link href={href(tab, "team")} aria-current={team ? "page" : undefined} className={cn("inline-flex min-h-11 items-center rounded-lg px-4 text-sm md:min-h-9", team ? "bg-surface font-medium text-fg shadow-card" : "text-fg-muted hover:text-fg")}>Team</Link>
            </nav>
          )
        }
      />

      {!team && counts[0] + counts[1] > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-primary/30 bg-primary-soft/50 p-3 sm:p-4">
          <p className="min-w-0 flex-1 basis-48 text-sm">
            <span className="font-medium">Call them one by one.</span> Calling mode opens each due follow-up in turn, with the last note and Save &amp; next.
          </p>
          <Link href="/calling" className={buttonClass("primary", "md", "w-full sm:w-auto")}><Phone className="h-4 w-4" aria-hidden /> Start calling</Link>
        </div>
      )}

      <nav className="mb-4 grid grid-cols-3 border-b border-border sm:flex sm:gap-x-1" aria-label="Follow-up period">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={href(t.key)}
            aria-current={tab === t.key ? "page" : undefined}
            className={cn(
              "-mb-px flex min-h-11 items-center justify-center gap-1.5 border-b-2 px-1 py-2.5 text-sm whitespace-nowrap transition-colors sm:justify-start sm:gap-2 sm:px-3",
              tab === t.key ? "border-primary font-medium text-fg" : "border-transparent text-fg-muted hover:text-fg",
            )}
          >
            {t.label}
            <span className={cn("tnum rounded-full px-1.5 text-xs", t.key === "overdue" && t.count > 0 ? "bg-danger-solid font-semibold text-on-solid" : "bg-surface-2 text-fg-muted")}>{t.count}<span className="sr-only"> {t.count === 1 ? "lead" : "leads"}</span></span>
          </Link>
        ))}
      </nav>

      {leads.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface">
          <EmptyState
            icon={tab === "overdue" ? CalendarCheck : AlarmClock}
            title={tab === "overdue" ? "No overdue follow-ups" : tab === "today" ? "No follow-ups due today" : "Nothing scheduled for the next 7 days"}
            description={team ? "Nothing here for your team. Switch tabs to see other follow-ups." : tab === "overdue" ? "You are all caught up. Start calling new leads." : "Set a follow-up when you log a call and it will show up here."}
            action={<Link href="/calling" className={buttonClass("primary")}><Phone className="h-4 w-4" aria-hidden /> Start calling</Link>}
          />
        </div>
      ) : (
        <>
        {leads.length === 100 && <p className="mb-2 text-xs text-fg-muted">Showing the first 100. Finish these and the rest will appear.</p>}
        <ul className="space-y-2">
          {leads.map((l) => {
            const s = l.status as LeadStatus;
            const overdue = !!l.nextFollowUpAt && l.nextFollowUpAt < now;
            return (
              <li key={l.id} className="rounded-2xl border border-border bg-surface p-4 shadow-card">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <Link href={`/leads/${l.id}`} className="min-w-0 flex-1 active:opacity-70">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="min-w-0 font-medium break-words text-fg">{l.name}</p>
                      <ScoreBadge label={l.scoreLabel} score={l.score} />
                      <Badge tone={LEAD_STATUS_TONE[s] ?? "neutral"}>{LEAD_STATUS_LABEL[s] ?? l.status}</Badge>
                    </div>
                    <p className="tnum mt-0.5 text-xs break-words text-fg-subtle">
                      {displayPhone(user, l)}{l.city ? ` · ${l.city}` : ""}{team && l.assignedTo ? ` · ${l.assignedTo.name}` : ""}
                    </p>
                    {l.nextFollowUpAt && (
                      <p className={cn("tnum mt-1.5 flex items-start gap-1.5 text-sm", overdue ? "font-medium text-danger" : "text-fg-muted")}>
                        <AlarmClock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                        {relativeTime(l.nextFollowUpAt)} · {tab === "upcoming" ? formatDate(l.nextFollowUpAt, true) : formatTime(l.nextFollowUpAt)}
                      </p>
                    )}
                    {l.activities[0]?.note && <p className="mt-1.5 line-clamp-2 text-sm text-fg-muted">“{l.activities[0].note}”</p>}
                  </Link>
                  <div className="flex min-w-0 flex-wrap gap-2 sm:shrink-0 sm:flex-nowrap">
                    {l.consent ? (
                      <>
                        <a href={`/api/leads/${l.id}/dial?via=tel`} className={buttonClass("success", "md", "min-w-0 flex-1 sm:flex-none")} aria-label={`Call ${l.name}`}>
                          <Phone className="h-4 w-4" aria-hidden /> Call
                        </a>
                        <a href={`/api/leads/${l.id}/dial?via=wa`} target="_blank" rel="noopener noreferrer" className={buttonClass("outline", "md", "min-w-0 flex-1 sm:flex-none")} aria-label={`WhatsApp ${l.name}`}>
                          <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp
                        </a>
                      </>
                    ) : (
                      <Link href={`/leads/${l.id}`} className={buttonClass("outline", "md", "min-w-0 flex-1 whitespace-normal sm:flex-none")}>
                        <ShieldAlert className="h-4 w-4 shrink-0 text-warning" aria-hidden /> Record consent first
                      </Link>
                    )}
                    <Link href={`/leads/${l.id}`} className={buttonClass("ghost", "icon", "hidden sm:inline-flex")} aria-label={`Open ${l.name}`}>
                      <ChevronRight className="h-4 w-4" aria-hidden />
                    </Link>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        </>
      )}
    </div>
  );
}
