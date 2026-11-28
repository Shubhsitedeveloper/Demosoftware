import Link from "next/link";
import { BadgeIndianRupee, Clock, Download, HandCoins, Landmark, PiggyBank, Wallet, CheckCircle2 } from "lucide-react";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { visibleUserIds } from "@/lib/access";
import { formatDate, formatINR, formatNum, monthKey, monthLabel, monthRange } from "@/lib/format";
import { payoutSheet, recentMonths, validMonth } from "@/lib/earnings";
import { PageHeader, Stat, EmptyState, Table, Avatar, Progress } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { MonthSelect } from "./month-select";
import { PayButton } from "./pay-dialog";

export const metadata = { title: "Earnings" };

export default async function EarningsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const user = await requireUser();
  const months = recentMonths(6);
  const month = validMonth((await searchParams).month, months[0]);
  return user.role === "AGENT" ? <AgentEarnings user={user} month={month} months={months} /> : <TeamEarnings user={user} month={month} months={months} />;
}

async function AgentEarnings({ user, month, months }: { user: CurrentUser; month: string; months: string[] }) {
  const { start, end } = monthRange(month);
  const [approved, applied, payouts, target] = await Promise.all([
    db.sale.findMany({
      where: { userId: user.id, status: "APPROVED", decidedAt: { gte: start, lt: end } },
      include: { product: { select: { name: true, bank: true } }, lead: { select: { id: true, name: true } } },
      orderBy: { decidedAt: "desc" },
    }),
    db.sale.findMany({ where: { userId: user.id, status: "APPLIED" }, select: { product: { select: { commission: true } } } }),
    db.payout.findMany({ where: { userId: user.id, month }, orderBy: { paidAt: "desc" } }),
    db.target.findUnique({ where: { userId_month: { userId: user.id, month } } }),
  ]);
  const earned = approved.reduce((s, a) => s + a.agentPayout, 0);
  const paid = payouts.reduce((s, p) => s + p.amount, 0);
  const due = Math.max(0, earned - paid);
  const pipeline = Math.round(applied.reduce((s, a) => s + a.product.commission, 0) * (user.payoutShare / 100) * 0.6);
  const byCard = new Map<string, { label: string; count: number; amount: number }>();
  for (const a of approved) {
    const k = `${a.product.bank} ${a.product.name}`;
    const row = byCard.get(k) ?? { label: k, count: 0, amount: 0 };
    row.count++;
    row.amount += a.agentPayout;
    byCard.set(k, row);
  }
  const cards = [...byCard.values()].sort((a, b) => b.amount - a.amount);
  const maxCard = cards[0]?.amount ?? 0;
  const isCurrent = month === monthKey();

  return (
    <div className="animate-in">
      <PageHeader title="My earnings" description={`${monthLabel(month)} · your share is ${user.payoutShare}%`} actions={<MonthSelect months={months} value={month} />} />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="col-span-2 rounded-2xl bg-[#0f1530] p-5 text-white shadow-card lg:col-span-1 dark:bg-primary-soft dark:text-fg">
          <p className="flex items-center gap-2 text-[13px] text-white/70 dark:text-fg-muted"><Wallet className="h-4 w-4" aria-hidden /> Earned this month</p>
          <p className="tnum mt-2 text-3xl font-semibold tracking-tight">{formatINR(earned)}</p>
          <p className="mt-1 text-xs text-white/60 dark:text-fg-muted">{formatNum(approved.length)} approved cards</p>
          {target && target.earning > 0 && (
            <div className="mt-4 space-y-1.5">
              <div className="flex justify-between text-xs text-white/60 dark:text-fg-muted"><span>Target {formatINR(target.earning)}</span><span className="tnum">{Math.min(100, Math.round((earned / target.earning) * 100))}%</span></div>
              <Progress value={earned} max={target.earning} tone="success" />
            </div>
          )}
        </div>
        <Stat label="Paid" value={formatINR(paid)} sub={payouts.length ? `${payouts.length} ${payouts.length === 1 ? "payment" : "payments"}` : "none yet"} icon={CheckCircle2} tone="success" />
        <Stat label="Due" value={formatINR(due)} sub="owed by the agency" icon={HandCoins} tone="warning" />
        <Stat label="Pipeline (estimate)" value={formatINR(isCurrent ? pipeline : 0)} sub={`${formatNum(applied.length)} applied, assuming ~60% approval`} icon={Clock} tone="info" />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_1.4fr]">
        <Card>
          <CardHeader title="Earnings by card" description="Which cards earn you the most" />
          <CardBody>
            {cards.length === 0 ? (
              <EmptyState icon={BadgeIndianRupee} title="No approvals yet this month" description="Follow up with customers who have applied to speed up approvals." />
            ) : (
              <ul className="space-y-4">
                {cards.map((c) => (
                  <li key={c.label}>
                    <div className="mb-1.5 flex items-center justify-between gap-2 text-sm">
                      <span className="truncate font-medium">{c.label}</span>
                      <span className="tnum shrink-0 text-fg-muted">{c.count} × · <span className="font-semibold text-fg">{formatINR(c.amount)}</span></span>
                    </div>
                    <Progress value={c.amount} max={maxCard} tone="success" />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Approved sales" description={monthLabel(month)} />
          {approved.length === 0 ? (
            <CardBody><p className="text-sm text-fg-muted">No approved sales.</p></CardBody>
          ) : (
            <ul className="divide-y divide-border">
              {approved.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <Link href={`/leads/${a.lead.id}`} className="font-medium hover:text-primary">{a.lead.name}</Link>
                    <p className="truncate text-xs text-fg-subtle">{a.product.bank} {a.product.name} · {formatDate(a.decidedAt)}</p>
                  </div>
                  <span className="tnum shrink-0 font-semibold text-success">+{formatINR(a.agentPayout)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {payouts.length > 0 && (
        <Card className="mt-5">
          <CardHeader title="Payment history" />
          <ul className="divide-y divide-border">
            {payouts.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                <span>{formatDate(p.paidAt, true)}{p.note && <span className="text-fg-subtle"> · {p.note}</span>}</span>
                <span className="tnum font-medium">{formatINR(p.amount)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

async function TeamEarnings({ user, month, months }: { user: CurrentUser; month: string; months: string[] }) {
  const ids = await visibleUserIds(user);
  const rows = await payoutSheet(month, ids);
  const isAdmin = user.role === "ADMIN";
  const t = rows.reduce(
    (s, r) => ({ approvals: s.approvals + r.approvals, gross: s.gross + r.gross, share: s.share + r.share, margin: s.margin + r.margin, paid: s.paid + r.paid, due: s.due + r.due }),
    { approvals: 0, gross: 0, share: 0, margin: 0, paid: 0, due: 0 },
  );

  return (
    <div className="animate-in">
      <PageHeader
        title={isAdmin ? "Earnings & payouts" : "Team earnings"}
        description={`${monthLabel(month)} · GroMo earnings and each agent's share`}
        actions={
          <>
            <MonthSelect months={months} value={month} />
            {isAdmin && (
              <a href={`/api/earnings/export?month=${month}`} className={buttonClass("outline", "md")}>
                <Download className="h-4 w-4" aria-hidden /> Export CSV
              </a>
            )}
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="GroMo earnings (gross)" value={formatINR(t.gross)} sub={`${formatNum(t.approvals)} approvals`} icon={BadgeIndianRupee} tone="primary" />
        <Stat label="Agent share" value={formatINR(t.share)} icon={Wallet} tone="info" />
        <Stat label="Agency margin" value={formatINR(t.margin)} sub={t.gross ? `${Math.round((t.margin / t.gross) * 100)}% of gross` : undefined} icon={Landmark} tone="success" />
        <Stat label="Payout due" value={formatINR(t.due)} sub={`${formatINR(t.paid)} paid`} icon={PiggyBank} tone="warning" />
      </div>

      <Card>
        <CardHeader title="Payouts by agent" description={isAdmin ? "Use Mark paid to record a payment. Every payment is written to the audit log." : "View only. Payments are recorded by an admin."} />
        {rows.length === 0 ? (
          <EmptyState icon={Wallet} title="No agents found" />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th className="text-right">Approvals</th>
                    <th className="text-right">GroMo earnings</th>
                    <th className="text-right">Share</th>
                    <th className="text-right">Agent payout</th>
                    <th className="text-right">Margin</th>
                    <th className="text-right">Paid</th>
                    <th className="text-right">Due</th>
                    {isAdmin && <th />}
                  </tr>
                </thead>
                <tbody className="tnum">
                  {rows.map((r) => (
                    <tr key={r.userId}>
                      <td><span className="flex items-center gap-2 font-medium"><Avatar name={r.name} className="h-7 w-7 text-[11px]" />{r.name}</span></td>
                      <td className="text-right">{formatNum(r.approvals)}</td>
                      <td className="text-right">{formatINR(r.gross)}</td>
                      <td className="text-right text-fg-muted">{r.payoutShare}%</td>
                      <td className="text-right font-medium">{formatINR(r.share)}</td>
                      <td className="text-right text-success">{formatINR(r.margin)}</td>
                      <td className="text-right text-fg-muted">{formatINR(r.paid)}</td>
                      <td className="text-right">{r.due > 0 ? <Badge tone="warning">{formatINR(r.due)}</Badge> : <Badge tone="success">Clear</Badge>}</td>
                      {isAdmin && <td className="text-right"><PayButton userId={r.userId} name={r.name} month={month} due={r.due} /></td>}
                    </tr>
                  ))}
                </tbody>
                <tfoot className="tnum border-t-2 border-border-strong text-sm font-semibold [&_td]:px-4 [&_td]:py-3">
                  <tr>
                    <td>Total</td>
                    <td className="text-right">{formatNum(t.approvals)}</td>
                    <td className="text-right">{formatINR(t.gross)}</td>
                    <td />
                    <td className="text-right">{formatINR(t.share)}</td>
                    <td className="text-right text-success">{formatINR(t.margin)}</td>
                    <td className="text-right">{formatINR(t.paid)}</td>
                    <td className="text-right">{formatINR(t.due)}</td>
                    {isAdmin && <td />}
                  </tr>
                </tfoot>
              </Table>
            </div>
            <ul className="divide-y divide-border md:hidden">
              {rows.map((r) => (
                <li key={r.userId} className="space-y-3 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2 font-medium"><Avatar name={r.name} className="h-7 w-7 text-[11px]" />{r.name}</span>
                    {isAdmin ? <PayButton userId={r.userId} name={r.name} month={month} due={r.due} /> : r.due > 0 ? <Badge tone="warning">Due {formatINR(r.due)}</Badge> : <Badge tone="success">Clear</Badge>}
                  </div>
                  <dl className="tnum grid grid-cols-3 gap-2 text-xs">
                    <div><dt className="text-fg-subtle">Approvals</dt><dd className="font-medium text-fg">{r.approvals}</dd></div>
                    <div><dt className="text-fg-subtle">GroMo</dt><dd className="font-medium text-fg">{formatINR(r.gross)}</dd></div>
                    <div><dt className="text-fg-subtle">Agent ({r.payoutShare}%)</dt><dd className="font-medium text-fg">{formatINR(r.share)}</dd></div>
                    <div><dt className="text-fg-subtle">Margin</dt><dd className="font-medium text-success">{formatINR(r.margin)}</dd></div>
                    <div><dt className="text-fg-subtle">Paid</dt><dd className="font-medium text-fg">{formatINR(r.paid)}</dd></div>
                    <div><dt className="text-fg-subtle">Due</dt><dd className="font-medium text-warning">{formatINR(r.due)}</dd></div>
                  </dl>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}
