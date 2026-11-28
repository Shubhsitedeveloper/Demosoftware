import Link from "next/link";
import { Trophy, Crown, Medal, PhoneCall, Send, CheckCircle2, Lock } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { visibleUserIds } from "@/lib/access";
import { formatINR, formatNum, monthKey, monthLabel, monthRange, plural } from "@/lib/format";
import { getLeaderboard, recentMonths, validMonth, type LeaderRow } from "@/lib/earnings";
import { PageHeader, EmptyState, Avatar, Progress } from "@/components/ui/misc";
import { Card, CardHeader } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { MonthSelect } from "../earnings/month-select";

export const metadata = { title: "Leaderboard" };

const METRICS = {
  earning: { label: "Earnings", key: (r: LeaderRow) => r.earning },
  approvals: { label: "Approvals", key: (r: LeaderRow) => r.approved },
  calls: { label: "Calls", key: (r: LeaderRow) => r.calls },
} as const;
type Metric = keyof typeof METRICS;

/** Working days (Mon-Sat) elapsed in the month, IST. */
function workingDaysElapsed(month: string) {
  const { start, end } = monthRange(month);
  const stop = Math.min(Date.now(), end.getTime());
  let n = 0;
  for (let t = start.getTime(); t < stop; t += 86400000) {
    const day = new Date(t + 330 * 60000).getUTCDay();
    if (day !== 0) n++;
  }
  return Math.max(1, n);
}

export default async function LeaderboardPage({ searchParams }: { searchParams: Promise<{ month?: string; metric?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const months = recentMonths(6);
  const month = validMonth(sp.month, months[0]);
  const metric: Metric = sp.metric && sp.metric in METRICS ? (sp.metric as Metric) : "earning";
  // Everyone sees the whole ranking (calls, links, approvals). Rupee amounts are shown only for
  // people whose data you are allowed to see: yourself, your own team, or everyone for the admin.
  const [all, visible] = await Promise.all([getLeaderboard(month, null), visibleUserIds(user)]);
  const showMoney = (r: LeaderRow) => visible === null || visible.includes(r.userId);
  const money = (r: LeaderRow) => (user.role === "AGENT" ? r.agentPayout : r.earning);
  // Rank order is shared by everyone; only the rupee amounts are private.
  const rows = [...all].sort((a, b) => METRICS[metric].key(b) - METRICS[metric].key(a) || b.approved - a.approved || b.calls - a.calls || a.name.localeCompare(b.name));
  const hasActivity = rows.some((r) => r.calls > 0 || r.linksSent > 0 || r.approved > 0);
  const hiddenMoney = rows.some((r) => !showMoney(r));
  const days = workingDaysElapsed(month);
  const myRank = rows.findIndex((r) => r.userId === user.id) + 1;
  const podium = rows.slice(0, 3);
  const href = (m: Metric) => `?${new URLSearchParams({ month, metric: m }).toString()}`;

  const metricValue = (r: LeaderRow) =>
    metric === "earning" ? (showMoney(r) ? formatINR(money(r)) : <span className="inline-flex items-center gap-1 text-fg-subtle"><Lock className="h-3 w-3" /> Private</span>)
    : metric === "approvals" ? plural(r.approved, "approval")
    : plural(r.calls, "call");

  return (
    <div className="animate-in">
      <PageHeader
        title="Leaderboard"
        description={`${monthLabel(month)}${myRank ? ` · You are #${myRank} of ${rows.length}` : ""}`}
        actions={<MonthSelect months={months} value={month} />}
      />

      <div className="mb-5 inline-flex rounded-xl border border-border bg-surface p-1 shadow-card" role="group" aria-label="Rank by">
        {(Object.keys(METRICS) as Metric[]).map((m) => (
          <Link
            key={m}
            href={href(m)}
            aria-current={metric === m ? "true" : undefined}
            scroll={false}
            className={cn("inline-flex min-h-11 cursor-pointer items-center rounded-lg px-4 py-1.5 text-sm transition-colors md:min-h-10", metric === m ? "bg-primary text-on-primary font-medium" : "text-fg-muted hover:text-fg")}
          >
            {METRICS[m].label}
          </Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <Card><EmptyState icon={Trophy} title="No team members yet" description="Add agents on the Team page and they will appear here." /></Card>
      ) : !hasActivity ? (
        <Card><EmptyState icon={Trophy} title={`No calls or sales in ${monthLabel(month)} yet`} description="The leaderboard fills in as soon as the first call is logged or the first link is sent." /></Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {podium.map((r, i) => {
              const Icon = i === 0 ? Crown : Medal;
              const tone = ["from-[#f7c948]/25 text-[#a86b00] dark:text-[#f7c948]", "from-[#a7b1c2]/30 text-[#5b6577] dark:text-[#c5ccd8]", "from-[#d08b52]/25 text-[#9a531d] dark:text-[#e3a978]"][i];
              return (
                <div key={r.userId} className={cn("relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br to-surface p-5 shadow-card", tone, i === 0 && "sm:order-2 sm:-translate-y-1", i === 1 && "sm:order-1", i === 2 && "sm:order-3", r.userId === user.id && "ring-2 ring-primary")}>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-sm font-semibold"><Icon className="h-4 w-4" /> #{i + 1}</span>
                    {r.userId === user.id && <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium text-on-primary">You</span>}
                  </div>
                  <div className="mt-4 flex items-center gap-3">
                    <Avatar name={r.name} className="h-11 w-11 text-sm" />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-fg">{r.name}</p>
                      <p className="tnum text-sm text-fg-muted">{metricValue(r)}</p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <Card>
            <CardHeader title="Full team" description="Progress against this month's targets" />
            <ol className="divide-y divide-border">
              {rows.map((r, i) => {
                const callTarget = r.target ? r.target.callsPerDay * days : 0;
                return (
                  <li key={r.userId} className={cn("grid grid-cols-[2rem_1fr] items-center gap-3 px-5 py-4 md:grid-cols-[2rem_minmax(0,1.3fr)_repeat(3,minmax(0,1fr))_minmax(0,1.2fr)]", r.userId === user.id && "bg-primary-soft/50")}>
                    <span className={cn("tnum text-center text-sm font-semibold", i < 3 ? "text-warning" : "text-fg-subtle")}>{i + 1}</span>
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={r.name} />
                      <div className="min-w-0">
                        <p className="truncate font-medium">{r.name}{r.userId === user.id && <span className="ml-1.5 text-xs text-primary">(you)</span>}</p>
                        <p className="text-xs text-fg-muted">{r.role === "TEAM_LEADER" ? "Team Leader" : "Agent"}{!r.active && " · no longer active"}</p>
                      </div>
                    </div>
                    <div className="tnum col-span-2 grid grid-cols-4 gap-2 pl-11 text-sm md:contents md:pl-0">
                      <Metric icon={PhoneCall} label="Calls" value={formatNum(r.calls)} />
                      <Metric icon={Send} label="Links" value={formatNum(r.linksSent)} />
                      <Metric icon={CheckCircle2} label="Approved" value={formatNum(r.approved)} />
                      <div className="md:hidden"><p className="text-[11px] text-fg-muted">Earnings</p><p className="font-medium">{showMoney(r) ? formatINR(money(r)) : <span className="text-fg-muted">Private</span>}</p></div>
                    </div>
                    <div className="col-span-2 space-y-2 pl-11 md:col-span-1 md:pl-0">
                      <div className="hidden items-baseline justify-between md:flex">
                        <span className="text-[11px] text-fg-muted">{user.role === "AGENT" ? "Your share" : "GroMo earnings"}</span>
                        <span className="tnum text-sm font-semibold">{showMoney(r) ? formatINR(money(r)) : <Lock className="h-3 w-3 text-fg-subtle" aria-label="Private" />}</span>
                      </div>
                      {r.target ? (
                        <>
                          <TargetBar label="Sales" value={r.approved} max={r.target.sales} />
                          <TargetBar label="Calls" value={r.calls} max={callTarget} />
                        </>
                      ) : (
                        <p className="text-xs text-fg-muted">No target set</p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </Card>
          {hiddenMoney && <p className="mt-3 text-xs text-fg-muted">Privacy: {user.role === "AGENT" ? "you see your own earnings only." : "you see earnings for your own team only."} Calls, links and approvals are shown for everyone.</p>}
          <p className="mt-1 text-xs text-fg-muted">Calls by call date, links by sent date, approvals and earnings by approval date.{month === monthKey() && ` Calls target = daily target × ${days} working ${days === 1 ? "day" : "days"} (Sundays excluded).`}</p>
        </>
      )}
    </div>
  );
}

function Metric({ icon: Icon, label, value }: { icon: typeof PhoneCall; label: string; value: string }) {
  return (
    <div>
      <p className="flex items-center gap-1 text-[11px] text-fg-muted"><Icon className="hidden h-3 w-3 md:inline" aria-hidden />{label}</p>
      <p className="font-medium">{value}</p>
    </div>
  );
}

function TargetBar({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div>
      <div className="mb-1 flex justify-between text-[11px] text-fg-muted">
        <span>{label} {formatNum(value)}/{formatNum(max)}</span>
        <span className="tnum">{Math.min(pct, 999)}%</span>
      </div>
      <Progress value={value} max={max} tone={pct >= 100 ? "success" : pct >= 60 ? "primary" : "warning"} label={`${label} against target`} />
    </div>
  );
}
