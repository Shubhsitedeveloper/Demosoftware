import Link from "next/link";
import {
  AlarmClock, ArrowRight, BadgeIndianRupee, CheckCircle2, Flame, IndianRupee, Link2, PhoneCall, PhoneIncoming, Percent, Trophy,
} from "lucide-react";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Avatar, EmptyState, PageHeader, Progress, Stat, Table } from "@/components/ui/misc";
import { Badge, ScoreBadge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { formatINR, formatNum } from "@/lib/format";
import { LEAD_STATUS_LABEL, LEAD_STATUS_TONE, type LeadStatus } from "@/lib/constants";
import { TrendChart } from "@/components/charts/trend-chart";
import { BarList } from "@/components/charts/bar-list";
import { Funnel } from "@/components/charts/funnel";
import { agentDashboard, teamDashboard } from "./_data";

export const metadata = { title: "Dashboard" };

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: false }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
const todayLabel = () =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" }).format(new Date());

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const user = await requireUser();
  const { denied } = await searchParams;
  return (
    <div className="animate-in">
      <PageHeader
        title={`${greeting()}, ${user.name.split(" ")[0]}`}
        description={todayLabel()}
        actions={
          <Link href="/calling" className={buttonClass("primary", "md")}>
            <PhoneCall className="h-4 w-4" aria-hidden /> Calling shuru karo
          </Link>
        }
      />
      {denied && (
        <p className="mb-4 rounded-xl bg-warning-soft px-4 py-2.5 text-sm text-warning" role="status">
          Us page ki permission aapke paas nahi hai.
        </p>
      )}
      {user.role === "AGENT" ? <AgentView user={user} /> : <TeamView user={user} />}
    </div>
  );
}

async function AgentView({ user }: { user: CurrentUser }) {
  const d = await agentDashboard(user);
  const pct = d.callTarget ? Math.round((d.calls / d.callTarget) * 100) : 0;
  return (
    <div className="space-y-5">
      <Card className="p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[13px] font-medium text-fg-muted">Aaj ke calls</p>
            <p className="tnum mt-1 text-3xl font-semibold tracking-tight">
              {d.calls}
              <span className="text-lg font-normal text-fg-subtle"> / {d.callTarget}</span>
            </p>
          </div>
          <p className="text-sm text-fg-muted">
            {pct >= 100 ? "Target poora! 🎉 Shabaash." : `Target ka ${pct}% — ${Math.max(0, d.callTarget - d.calls)} calls baaki`}
          </p>
        </div>
        <div className="mt-3">
          <Progress value={d.calls} max={d.callTarget} tone={pct >= 100 ? "success" : "primary"} />
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Connected aaj" value={d.connected} icon={PhoneIncoming} tone="info" sub={d.calls ? `${Math.round((d.connected / d.calls) * 100)}% connect rate` : undefined} />
        <Stat label="Links bheje aaj" value={d.links} icon={Link2} tone="warning" />
        <Stat label="Approvals (month)" value={d.approvals} icon={CheckCircle2} tone="success" sub={`Target ${d.salesTarget}`} />
        <Stat label="Meri kamaai (month)" value={formatINR(d.earning)} icon={IndianRupee} tone="accent" />
      </div>

      <Card>
        <CardHeader
          title="Abhi ye karo"
          description="AI score ke hisaab se sabse garam leads pehle"
          action={
            <Link href="/followups" className={buttonClass("outline", "sm")}>
              <AlarmClock className="h-3.5 w-3.5" aria-hidden /> Follow-ups
            </Link>
          }
        />
        <CardBody className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Link href="/followups" className={`rounded-xl px-3 py-2 text-sm ${d.overdue ? "bg-danger-soft text-danger" : "bg-surface-2 text-fg-muted"}`}>
              <span className="tnum font-semibold">{d.overdue}</span> overdue follow-ups
            </Link>
            <span className="rounded-xl bg-surface-2 px-3 py-2 text-sm text-fg-muted">
              <span className="tnum font-semibold text-fg">{d.dueToday}</span> aaj due
            </span>
          </div>
          {d.hotLeads.length === 0 ? (
            <EmptyState icon={Flame} title="Abhi koi hot lead nahi" description="Calling queue se agla lead lo — AI har call ke baad score update karta hai." />
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {d.hotLeads.map((l) => (
                <li key={l.id}>
                  <Link href={`/leads/${l.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2/60">
                    <Avatar name={l.name} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{l.name}</p>
                      <p className="truncate text-xs text-fg-muted">
                        {l.city ?? "—"} · {l.scoreReason?.split(" · ")[0] ?? ""}
                      </p>
                    </div>
                    <div className="hidden sm:block">
                      <Badge tone={LEAD_STATUS_TONE[l.status as LeadStatus] ?? "neutral"}>{LEAD_STATUS_LABEL[l.status as LeadStatus] ?? l.status}</Badge>
                    </div>
                    <ScoreBadge label={l.scoreLabel} score={l.score} />
                    <ArrowRight className="h-4 w-4 text-fg-subtle" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link href="/calling" className={buttonClass("primary", "lg", "w-full")}>
            <PhoneCall className="h-4 w-4" aria-hidden /> Calling shuru karo
          </Link>
        </CardBody>
      </Card>
    </div>
  );
}

async function TeamView({ user }: { user: CurrentUser }) {
  const d = await teamDashboard(user);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat
          label="Calls aaj"
          value={formatNum(d.callsToday)}
          icon={PhoneCall}
          tone="primary"
          sub={d.callTarget ? `Target ${formatNum(d.callTarget)} · ${d.connectedToday} connected` : `${d.connectedToday} connected`}
        />
        <Stat label="Links bheje aaj" value={formatNum(d.linksToday)} icon={Link2} tone="warning" />
        <Stat label="Approvals (month)" value={formatNum(d.approvalsMonth)} icon={CheckCircle2} tone="success" />
        <Stat label="GroMo kamaai (month)" value={formatINR(d.earningMonth)} icon={BadgeIndianRupee} tone="accent" sub={`Agent payout ${formatINR(d.payoutMonth)}`} />
        <div className="col-span-2 lg:col-span-1">
          <Stat label="Conversion" value={`${d.conversion}%`} icon={Percent} tone="info" sub={`${d.linksMonth} links → ${d.approvalsMonth} approved`} />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Calls — pichhle 14 din" />
          <CardBody>
            <TrendChart data={d.trend} series={[{ key: "calls", label: "Calls", color: 1 }]} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Links aur approvals — pichhle 14 din" />
          <CardBody>
            <TrendChart
              data={d.trend}
              series={[
                { key: "links", label: "Links sent", color: 2 },
                { key: "approvals", label: "Approvals", color: 3 },
              ]}
            />
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Sales funnel" description="Sabhi leads, abhi ka status" />
          <CardBody>
            <Funnel stages={d.funnel} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Top cards (is mahine)" description="GroMo kamaai ke hisaab se" />
          <CardBody>
            {d.topCards.length ? (
              <BarList items={d.topCards.map((c) => ({ name: c.name, value: c.earning, sub: `${c.approvals} approved` }))} format={formatINR} />
            ) : (
              <EmptyState icon={BadgeIndianRupee} title="Is mahine abhi koi approval nahi" />
            )}
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Leaderboard"
            description="Is mahine ki GroMo kamaai"
            action={
              <Link href="/leaderboard" className={buttonClass("ghost", "sm")}>
                Poora dekho <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            }
          />
          <CardBody>
            {d.leaderboard.length ? (
              <ol className="space-y-2">
                {d.leaderboard.map((a, i) => (
                  <li key={a.id} className="flex items-center gap-3 rounded-xl px-2 py-2">
                    <span className={`tnum grid h-7 w-7 place-items-center rounded-full text-xs font-semibold ${i === 0 ? "bg-warning-soft text-warning" : "bg-surface-2 text-fg-muted"}`}>
                      {i === 0 ? <Trophy className="h-3.5 w-3.5" aria-label="Rank 1" /> : i + 1}
                    </span>
                    <Avatar name={a.name} />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{a.name}</span>
                    <span className="tnum text-xs text-fg-muted">{a.approvals} approved</span>
                    <span className="tnum w-20 text-right text-sm font-semibold">{formatINR(a.earning)}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyState icon={Trophy} title="Abhi leaderboard khaali hai" />
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Lead source performance" description="Kahan se aaye leads sabse zyada approve hote hain" />
          <CardBody className="px-0">
            <Table>
              <thead>
                <tr>
                  <th>Source</th>
                  <th className="text-right!">Leads</th>
                  <th className="text-right!">Approved</th>
                  <th className="text-right!">Rate</th>
                </tr>
              </thead>
              <tbody>
                {d.sources.map((s) => (
                  <tr key={s.name}>
                    <td className="font-medium">{s.name}</td>
                    <td className="tnum text-right">{s.leads}</td>
                    <td className="tnum text-right">{s.approved}</td>
                    <td className="tnum text-right">{s.rate}%</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
