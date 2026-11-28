import Link from "next/link";
import {
  AlarmClock, ArrowRight, BadgeIndianRupee, CheckCircle2, Circle, FileUp, Flame, IndianRupee, Link2, PhoneCall, PhoneIncoming, Percent, Trophy, Upload, UserPlus, Wallet,
} from "lucide-react";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Avatar, EmptyState, PageHeader, Progress, Stat, Table } from "@/components/ui/misc";
import { Badge, ScoreBadge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { formatINR, formatNum, plural } from "@/lib/format";
import { LEAD_STATUS_LABEL, LEAD_STATUS_TONE, type LeadStatus } from "@/lib/constants";
import { TrendChart } from "@/components/charts/trend-chart";
import { FirstRunTips } from "@/components/shell/first-run-tips";
import { BarList } from "@/components/charts/bar-list";
import { Funnel } from "@/components/charts/funnel";
import { adminSetup, agentDashboard, teamDashboard, teamToday, type SetupStep } from "./_data";
import { agentEarningsHref, agentLeadsHref, teamTodayLabel } from "./drill";

export const metadata = { title: "Dashboard" };

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: false }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
const todayLabel = () =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" }).format(new Date());

export default async function DashboardPage() {
  const user = await requireUser();
  return (
    <div className="animate-in">
      <PageHeader
        title={`${greeting()}, ${user.name.split(" ")[0]}`}
        description={todayLabel()}
        actions={
          user.role === "ADMIN" ? undefined : (
            <Link href="/calling" className={buttonClass("primary", "md")}>
              <PhoneCall className="h-4 w-4" aria-hidden /> Start calling
            </Link>
          )
        }
      />
      {user.role === "AGENT" ? <AgentView user={user} /> : <TeamView user={user} />}
    </div>
  );
}

async function AgentView({ user }: { user: CurrentUser }) {
  const d = await agentDashboard(user);
  const pct = d.callTarget ? Math.round((d.calls / d.callTarget) * 100) : 0;
  return (
    <div className="space-y-5">
      <FirstRunTips
        storageKey="tips-agent-v1"
        title="How to use this app"
        steps={[
          <span key="1"><span className="font-medium text-fg">Add your GroMo links</span> once, under <Link href="/cards" className="font-medium text-primary underline underline-offset-2">Cards &amp; Links</Link>, so every sale is paid to you.</span>,
          <span key="2">Tap <span className="font-medium text-fg">Start calling</span>. The app picks who to call next: due follow-ups first, then the hottest leads.</span>,
          <span key="3">After each call, tap what happened, then <span className="font-medium text-fg">Save &amp; next</span>. If the customer says &ldquo;call me later&rdquo;, pick a follow-up time and they come back to you then.</span>,
          <span key="4">Customer interested? Tap <span className="font-medium text-fg">Send GroMo link</span> to send the application on WhatsApp. When GroMo approves the card, your share shows under <span className="font-medium text-fg">My earnings</span>.</span>,
        ]}
      />
      {d.cardsWithoutMyLink > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary-soft/50 p-4 text-sm" role="status">
          <p className="min-w-0 flex-1 basis-56">
            <span className="font-medium">Save your GroMo links.</span>{" "}
            {d.cardsWithNoLink > 0
              ? `${plural(d.cardsWithNoLink, "card")} cannot be shared until you add your link.`
              : `${plural(d.cardsWithoutMyLink, "card")} still ${d.cardsWithoutMyLink === 1 ? "uses" : "use"} the agency's default link, so add your own to be sure each sale is credited to you.`}
          </p>
          <Link href="/cards?need=links#catalog" className={buttonClass("outline", "sm")}><Link2 className="h-3.5 w-3.5" aria-hidden /> Add my links</Link>
        </div>
      )}
      <Card className="p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[13px] font-medium text-fg-muted">Calls today</p>
            <p className="tnum mt-1 text-3xl font-semibold tracking-tight">
              {d.calls}
              <span className="text-lg font-normal text-fg-subtle"> / {d.callTarget}</span>
            </p>
          </div>
          <p className="text-sm text-fg-muted">
            {pct >= 100 ? "Target reached. Great work." : `${pct}% of target · ${plural(Math.max(0, d.callTarget - d.calls), "call")} to go`}
          </p>
        </div>
        <div className="mt-3">
          <Progress value={d.calls} max={d.callTarget} tone={pct >= 100 ? "success" : "primary"} label="Calls today against target" />
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Connected today" value={d.connected} icon={PhoneIncoming} tone="info" sub={d.calls ? `${Math.round((d.connected / d.calls) * 100)}% connect rate` : undefined} />
        <Stat label="Links sent today" value={d.links} icon={Link2} tone="warning" />
        <Stat label="Approvals this month" value={d.approvals} icon={CheckCircle2} tone="success" sub={`Target ${d.salesTarget}`} />
        <Link href="/earnings" className="block rounded-2xl hover:opacity-90 active:opacity-70" aria-label={`My earnings this month: ${formatINR(d.earning)}. Open my earnings`}>
          <Stat label="My earnings this month" value={formatINR(d.earning)} icon={IndianRupee} tone="primary" sub={<>{d.gross ? `${user.payoutShare}% of ${formatINR(d.gross)}` : `Your share is ${user.payoutShare}%`} <ArrowRight className="h-3 w-3" aria-hidden /></>} />
        </Link>
      </div>

      <Card>
        <CardHeader
          title="Do this next"
          description="Your hottest leads first, ranked by AI score"
          action={
            <Link href="/followups" className={buttonClass("outline", "sm")}>
              <AlarmClock className="h-3.5 w-3.5" aria-hidden /> Follow-ups
            </Link>
          }
        />
        <CardBody className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Link href="/followups" className={`inline-flex min-h-11 items-center gap-1 rounded-xl px-3 py-2 text-sm ${d.overdue ? "bg-danger-soft text-danger" : "bg-surface-2 text-fg-muted"}`}>
              <span className="tnum font-semibold">{d.overdue}</span> overdue {d.overdue === 1 ? "follow-up" : "follow-ups"}
            </Link>
            <span className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-surface-2 px-3 py-2 text-sm text-fg-muted">
              <span className="tnum font-semibold text-fg">{d.dueToday}</span> due today
            </span>
          </div>
          {d.hotLeads.length === 0 ? (
            <EmptyState icon={Flame} title="No hot leads right now" description="Take the next lead from the calling queue. The AI updates scores after every call." />
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {d.hotLeads.map((l) => (
                <li key={l.id}>
                  <Link href={`/leads/${l.id}`} prefetch={false} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2/60">
                    <Avatar name={l.name} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium break-words">{l.name}</p>
                      <p className="text-xs text-fg-muted">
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
            <PhoneCall className="h-4 w-4" aria-hidden /> Start calling
          </Link>
        </CardBody>
      </Card>
    </div>
  );
}

async function TeamView({ user }: { user: CurrentUser }) {
  const [d, setup, todayRows] = await Promise.all([teamDashboard(user), user.role === "ADMIN" ? adminSetup(user.id) : Promise.resolve(null), teamToday(user)]);
  const isAdmin = user.role === "ADMIN";
  // Phones: the day first. Shortcuts (one compact row), then Team today and today's numbers, then the setup
  // checklist and the money tips (open on the first visit only). A new agency with no agents yet sees the setup
  // checklist straight under the shortcuts instead, because there is no day to show.
  // From sm up: shortcuts, tips, setup, stats, Team today (it all fits on one screen there).
  const setupCard = setup ? <SetupChecklist steps={setup} /> : null;
  const setupFirst = todayRows.length === 0;
  return (
    <div className="flex flex-col gap-5">
      {isAdmin && <OwnerShortcuts />}
      {setupFirst && setupCard}
      <Card>
        <CardHeader title="Team today" description="Calls, connected calls and links since midnight; overdue follow-ups right now. Tap an agent to open their leads." />
        <CardBody className="px-0">
          {todayRows.length === 0 ? (
            <div className="px-5"><EmptyState title="No active agents yet" description="Add your team on the Team page to see their day here." /></div>
          ) : (
            <>
              {/* Phones: one card per agent, so every number stays on screen. */}
              <ul className="divide-y divide-border border-t border-border sm:hidden">
                {todayRows.map((r) => (
                  <li key={r.id}>
                    <Link href={agentLeadsHref(r.id)} prefetch={false} aria-label={teamTodayLabel(r)} className="flex items-center gap-3 px-5 py-3 hover:bg-surface-2/60">
                      <Avatar name={r.name} />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium break-words">{r.name}</p>
                        <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-fg-muted">
                          <div className="flex gap-1"><dt>Calls</dt><dd className="tnum font-medium text-fg">{formatNum(r.calls)}{r.target ? <span className="font-normal text-fg-subtle"> / {r.target}</span> : null}</dd></div>
                          <div className="flex gap-1"><dt>Connected</dt><dd className="tnum font-medium text-fg">{formatNum(r.connected)}</dd></div>
                          <div className="flex gap-1"><dt>Links</dt><dd className="tnum font-medium text-fg">{formatNum(r.links)}</dd></div>
                          <div className="flex gap-1"><dt>Overdue</dt><dd className={`tnum font-medium ${r.overdue > 0 ? "text-danger" : "text-fg"}`}>{formatNum(r.overdue)}</dd></div>
                        </dl>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
              <Table className="hidden sm:block">
                <thead>
                  <tr>
                    <th scope="col">Agent</th>
                    <th scope="col" className="text-right!">Calls</th>
                    <th scope="col" className="text-right!">Connected</th>
                    <th scope="col" className="text-right!">Links</th>
                    <th scope="col" className="text-right!">Overdue</th>
                  </tr>
                </thead>
                <tbody>
                  {todayRows.map((r) => (
                    <tr key={r.id}>
                      <th scope="row" className="p-0! text-left font-medium">
                        <Link href={agentLeadsHref(r.id)} prefetch={false} aria-label={teamTodayLabel(r)} className="flex min-h-11 items-center px-4 py-2 text-sm text-fg break-words whitespace-normal hover:text-primary hover:underline">
                          {r.name}
                        </Link>
                      </th>
                      <td className="tnum text-right">
                        {formatNum(r.calls)}
                        {r.target ? <span className="text-fg-subtle"> / {r.target}</span> : null}
                      </td>
                      <td className="tnum text-right">{formatNum(r.connected)}</td>
                      <td className="tnum text-right">{formatNum(r.links)}</td>
                      <td className="tnum text-right">{r.overdue > 0 ? <Badge tone="danger">{formatNum(r.overdue)}</Badge> : <span className="text-fg-subtle">0</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </>
          )}
        </CardBody>
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:-order-1 lg:grid-cols-5">
        <Stat
          label="Calls today"
          value={formatNum(d.callsToday)}
          icon={PhoneCall}
          tone="primary"
          sub={d.callTarget ? `Target ${formatNum(d.callTarget)} · ${d.connectedToday} connected` : `${d.connectedToday} connected`}
        />
        <Stat label="Links sent today" value={formatNum(d.linksToday)} icon={Link2} tone="warning" sub={`${formatNum(d.linksMonth)} this month`} />
        <Stat label="Approvals this month" value={formatNum(d.approvalsMonth)} icon={CheckCircle2} tone="success" sub="by approval date" />
        <Stat label="GroMo earnings" value={formatINR(d.earningMonth)} icon={BadgeIndianRupee} tone="primary" sub={isAdmin ? `Agents ${formatINR(d.payoutMonth)} · agency ${formatINR(d.marginMonth)}` : `Agent share ${formatINR(d.payoutMonth)}`} />
        <div className="col-span-2 lg:col-span-1">
          <Stat label="Conversion" value={`${d.conversion}%`} icon={Percent} tone="info" sub={`${formatNum(d.approvalsMonth)} approved of ${plural(d.linksMonth, "link")} this month`} />
        </div>
      </div>

      {!setupFirst && setupCard}
      {isAdmin && (
        <div className="sm:-order-3">
          <FirstRunTips
            storageKey="tips-owner-v1"
            mode="collapse"
            title="How the money works"
            steps={[
              <span key="1">Agents send customers your GroMo links. GroMo pays the agency for every card it approves.</span>,
              <span key="2">Whenever you get a new report from GroMo (weekly works well), tap <span className="font-medium text-fg">Import GroMo report</span>. Approvals and each agent&apos;s earnings update by themselves.</span>,
              <span key="3">Each agent earns their share (set on the Team page) of what GroMo pays. <span className="font-medium text-fg">Pay agents</span> shows who is owed how much; record each payment there.</span>,
              <span key="4">If GroMo later reverses an approval, that earning comes off what the agent is owed (if it was already paid, Pay agents shows it as overpaid). The report preview shows this before anything changes.</span>,
            ]}
          />
        </div>
      )}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Calls in the last 14 days" />
          <CardBody>
            <TrendChart data={d.trend} series={[{ key: "calls", label: "Calls", color: 1 }]} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Links and approvals in the last 14 days" description="Links by sent date, approvals by approval date" />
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

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Sales funnel" description="All leads by current status" />
          <CardBody>
            <Funnel stages={d.funnel} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Top cards this month" description="By GroMo earnings" />
          <CardBody>
            {d.topCards.length ? (
              <BarList items={d.topCards.map((c) => ({ name: c.name, value: c.earning, sub: `${c.approvals} approved` }))} format={formatINR} />
            ) : (
              <EmptyState icon={BadgeIndianRupee} title="No approvals yet this month" />
            )}
          </CardBody>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Leaderboard"
            description="GroMo earnings this month"
            action={
              <Link href="/leaderboard" className={buttonClass("ghost", "sm")}>
                View all <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            }
          />
          <CardBody>
            {d.leaderboard.length ? (
              <ol className="space-y-2">
                {d.leaderboard.map((a, i) => (
                  <li key={a.id}>
                    <Link href={agentEarningsHref(a.id)} prefetch={false} className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-2 py-2 hover:bg-surface-2/60">
                      <span className={`tnum grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${i === 0 ? "bg-warning-soft text-warning" : "bg-surface-2 text-fg-muted"}`}>
                        {i === 0 ? <Trophy className="h-3.5 w-3.5" aria-label="Rank 1" /> : i + 1}
                      </span>
                      <Avatar name={a.name} />
                      <span className="min-w-0 flex-1 basis-24 text-sm font-medium break-words">{a.name}</span>
                      <span className="tnum hidden text-xs text-fg-muted sm:inline">{a.approvals} approved</span>
                      <span className="tnum ml-auto text-right text-sm font-semibold">{formatINR(a.earning)}</span>
                    </Link>
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyState icon={Trophy} title="No approvals yet this month" description="Agents appear here after their first approved card." />
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Lead source performance" description="Which lead sources convert to approvals most often" />
          <CardBody className="px-0">
            {/* Phones: one row per source with the numbers underneath, so nothing is cut off. */}
            <ul className="divide-y divide-border border-t border-border sm:hidden">
              {d.sources.map((s) => (
                <li key={s.name} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-5 py-3">
                  <span className="min-w-0 text-sm font-medium break-words">{s.name}</span>
                  <span className="tnum text-sm font-semibold">{s.rate}%</span>
                  <span className="tnum basis-full text-xs text-fg-muted">{plural(s.approved, "approval")} from {plural(s.leads, "lead")}</span>
                </li>
              ))}
            </ul>
            <Table className="hidden sm:block">
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col" className="text-right!">Leads</th>
                  <th scope="col" className="text-right!">Approved</th>
                  <th scope="col" className="text-right!">Rate</th>
                </tr>
              </thead>
              <tbody>
                {d.sources.map((s) => (
                  <tr key={s.name}>
                    <th scope="row" className="text-left font-medium break-words whitespace-normal! text-fg! text-sm!">{s.name}</th>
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

/** The owner's everyday jobs, one tap each (on a phone most of them are otherwise behind the More menu). */
function OwnerShortcuts() {
  const items = [
    { href: "/sales/import", icon: FileUp, label: "Import GroMo report", short: "Import report", sub: "Update approvals and earnings", primary: true },
    { href: "/earnings", icon: Wallet, label: "Pay agents", short: "Pay agents", sub: "See who is owed and record a payment" },
    { href: "/leads/import", icon: Upload, label: "Import leads", short: "Import leads", sub: "Add customers to call from a CSV file" },
    { href: "/team", icon: UserPlus, label: "Add agents", short: "Add agents", sub: "Logins, targets and their share" },
  ];
  // Phones: one compact row of four (icon and a short name), so the day's numbers start in the first screen.
  return (
    <nav aria-label="Quick actions" className="grid grid-cols-4 gap-2 sm:-order-4 sm:grid-cols-2 sm:gap-3 lg:grid-cols-4">
      {items.map((it) => (
        <Link
          key={it.href}
          href={it.href}
          className={`flex min-h-11 flex-col items-center gap-1 rounded-2xl border px-1 py-2.5 text-center shadow-card transition-colors active:opacity-80 sm:items-start sm:p-3.5 sm:text-left ${it.primary ? "border-primary bg-primary text-on-primary hover:bg-primary-hover" : "border-border bg-surface hover:bg-surface-2"}`}
        >
          <it.icon className="h-5 w-5" aria-hidden />
          <span className="text-xs leading-tight font-semibold sm:hidden">{it.short}</span>
          <span className="hidden text-sm leading-snug font-semibold sm:inline">{it.label}</span>
          <span className={`hidden text-xs leading-snug sm:inline ${it.primary ? "opacity-85" : "text-fg-muted"}`}>{it.sub}</span>
        </Link>
      ))}
    </nav>
  );
}

/**
 * The owner's setup checklist, kept short: a progress line and only the steps still to do, each one tap away.
 * The next step also says why it matters; the others are a single line.
 */
function SetupChecklist({ steps }: { steps: SetupStep[] }) {
  const done = steps.filter((s) => s.done).length;
  const todo = steps.filter((s) => !s.done);
  return (
    <Card className="sm:-order-2">
      <div className="px-5 pt-4 pb-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="text-[15px] font-semibold tracking-tight text-fg">Finish setting up</h2>
          <span className="tnum text-[13px] text-fg-muted">{done} of {steps.length} done</span>
        </div>
        <div className="mt-2">
          <Progress value={done} max={steps.length} label="Setup steps done" />
        </div>
      </div>
      <ol className="divide-y divide-border border-t border-border">
        {todo.map((s, i) => (
          <li key={s.key}>
            <Link href={s.href} className="flex min-h-11 items-center gap-3 px-5 py-2.5 hover:bg-surface-2/60">
              <Circle className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium break-words">{s.title}</span>
                {i === 0 && <span className="block text-xs text-fg-muted">{s.detail}</span>}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary">
                {s.cta} <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}
