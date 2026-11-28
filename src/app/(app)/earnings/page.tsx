import { targetFor } from "@/lib/earnings";
import Link from "next/link";
import { ArrowLeft, BadgeIndianRupee, Clock, Download, HandCoins, Landmark, PiggyBank, TriangleAlert, Wallet, CheckCircle2 } from "lucide-react";
import { notFound } from "next/navigation";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { visibleUserIds } from "@/lib/access";
import { formatDate, formatINR, formatNum, monthKey, monthLabel, monthRange, plural } from "@/lib/format";
import { ledgerBalanceOf, payoutSheet, recentMonths, validMonth } from "@/lib/earnings";
import { appliedSharePercent, shareFor } from "@/lib/sales-core";
import { PageHeader, Stat, EmptyState, Table, Avatar, Progress } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { MonthSelect } from "./month-select";
import { PayButton, VoidPayoutButton } from "./pay-dialog";

export const metadata = { title: "Earnings" };

const LIST_LIMIT = 200;

export default async function EarningsPage({ searchParams }: { searchParams: Promise<{ month?: string; agent?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const months = recentMonths(6);
  const month = validMonth(sp.month, months[0]);
  if (user.role === "AGENT") return <AgentEarnings viewer={user} subject={user} month={month} months={months} />;
  if (sp.agent) {
    // drill-down: one agent's sheet, only for people allowed to see that agent
    const ids = await visibleUserIds(user);
    const id = sp.agent.slice(0, 64);
    if (ids !== null && !ids.includes(id)) notFound();
    const subject = await db.user.findUnique({ where: { id }, select: { id: true, name: true, role: true, payoutShare: true } });
    if (!subject) notFound();
    return <AgentEarnings viewer={user} subject={subject} month={month} months={months} />;
  }
  return <TeamEarnings user={user} month={month} months={months} />;
}

type Subject = { id: string; name: string; role: string; payoutShare: number };

async function AgentEarnings({ viewer, subject, month, months }: { viewer: CurrentUser; subject: Subject; month: string; months: string[] }) {
  const { start, end } = monthRange(month);
  const self = viewer.id === subject.id;
  const isAdmin = viewer.role === "ADMIN";
  const sharePct = shareFor(subject);
  const approvedWhere = { userId: subject.id, status: "APPROVED", decidedAt: { gte: start, lt: end } };
  const [approved, totals, byProduct, appliedByProduct, payouts, target] = await Promise.all([
    db.sale.findMany({
      where: approvedWhere,
      select: {
        id: true, earning: true, agentPayout: true, reference: true, source: true, decidedAt: true,
        product: { select: { name: true, bank: true } },
        lead: { select: { id: true, name: true } },
      },
      orderBy: [{ decidedAt: "desc" }, { id: "asc" }],
      take: LIST_LIMIT,
    }),
    db.sale.aggregate({ where: approvedWhere, _count: true, _sum: { earning: true, agentPayout: true } }),
    db.sale.groupBy({ by: ["productId"], where: approvedWhere, _count: true, _sum: { earning: true, agentPayout: true } }),
    db.sale.groupBy({ by: ["productId"], where: { userId: subject.id, status: "APPLIED" }, _count: true }),
    db.payout.findMany({ where: { userId: subject.id, month }, orderBy: [{ paidAt: "desc" }, { id: "asc" }] }),
    targetFor(subject.id, month),
  ]);
  // The same net ledger as the payout sheet, the Pay dialog and the payment guard.
  const ledger = subject.role === "ADMIN" ? null : await ledgerBalanceOf(subject.id, month);
  const carried = ledger?.carried ?? 0;
  const paidLater = ledger?.paidLater ?? 0;
  const products = await db.product.findMany({
    where: { id: { in: [...new Set([...byProduct, ...appliedByProduct].map((g) => g.productId))] } },
    select: { id: true, name: true, bank: true, commission: true },
  });
  const pm = new Map(products.map((p) => [p.id, p]));

  const count = totals._count;
  const gross = totals._sum.earning ?? 0;
  const earned = subject.role === "ADMIN" ? 0 : (totals._sum.agentPayout ?? 0);
  const paid = payouts.filter((p) => !p.voidedAt).reduce((n, p) => n + p.amount, 0);
  const due = ledger?.due ?? 0;
  const overpaid = ledger?.overpaid ?? 0;
  const appliedCount = appliedByProduct.reduce((n, g) => n + g._count, 0);
  const pipeline = Math.round(appliedByProduct.reduce((n, g) => n + g._count * (pm.get(g.productId)?.commission ?? 0), 0) * (sharePct / 100) * 0.6);
  const cards = byProduct
    .map((g) => ({ label: `${pm.get(g.productId)?.bank ?? ""} ${pm.get(g.productId)?.name ?? "Card"}`.trim(), count: g._count, amount: g._sum.agentPayout ?? 0 }))
    .sort((a, b) => b.amount - a.amount);
  const maxCard = cards[0]?.amount ?? 0;
  const isCurrent = month === monthKey();
  const who = self ? "you" : subject.name;

  return (
    <div className="animate-in">
      {!self && (
        <Link href={`/earnings?month=${month}`} className="mb-3 inline-flex min-h-11 items-center gap-1.5 text-sm text-fg-muted hover:text-fg">
          <ArrowLeft className="h-4 w-4" aria-hidden /> All agents
        </Link>
      )}
      <PageHeader
        title={self ? "My earnings" : `${subject.name}'s earnings`}
        description={`${monthLabel(month)} · ${self ? "your" : "their"} share is ${sharePct}% of each GroMo payout`}
        actions={
          <>
            <MonthSelect months={months} value={month} />
            {!self && isAdmin && subject.role !== "ADMIN" && <PayButton userId={subject.id} name={subject.name} month={month} due={due} />}
          </>
        }
      />

      {carried !== 0 && (
        <p className="mb-4 flex items-start gap-2 rounded-xl bg-surface-2 px-4 py-3 text-sm" role="status">
          <TriangleAlert className={`mt-0.5 h-4 w-4 shrink-0 ${carried > 0 ? "text-warning" : "text-danger"}`} aria-hidden />
          <span>
            <span className="font-medium">{carried > 0 ? `${formatINR(carried)} is still unpaid from earlier months.` : `${formatINR(-carried)} was overpaid in earlier months.`}</span>{" "}
            {carried > 0 ? "It is included in the amount due below." : "It has been deducted from the amount due below."}
          </span>
        </p>
      )}

      {paidLater > 0 && (
        <p className="mb-4 flex items-start gap-2 rounded-xl bg-surface-2 px-4 py-3 text-sm" role="status">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
          <span>
            <span className="font-medium">{formatINR(paidLater)} was paid for later months.</span>{" "}
            It has been deducted from the amount due below, so nothing is paid twice.
          </span>
        </p>
      )}

      {overpaid > 0 && (
        <p className="mb-4 flex items-start gap-2 rounded-xl bg-warning-soft px-4 py-3 text-sm" role="status">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <span>
            <span className="font-medium">{formatINR(overpaid)} overpaid so far.</span>{" "}
            {self ? "You have" : `${subject.name} has`} been paid more than {self ? "you" : "they"} earned across all months, usually because an approved sale was later reversed. The agency will adjust it in a later payment.
          </span>
        </p>
      )}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="col-span-2 min-w-0 rounded-2xl bg-[#0f1530] p-5 text-white shadow-card lg:col-span-1 dark:bg-primary-soft dark:text-fg">
          <p className="flex items-center gap-2 text-[13px] text-white/80 dark:text-fg-muted"><Wallet className="h-4 w-4" aria-hidden /> Earned in {monthLabel(month)}</p>
          <p className="tnum mt-2 text-3xl font-semibold tracking-tight">{formatINR(earned)}</p>
          <p className="mt-1 text-xs text-white/75 dark:text-fg-muted">{plural(count, "approved card")} · GroMo paid {formatINR(gross)}</p>
          {target && target.earning > 0 && (
            <div className="mt-4 space-y-1.5">
              <div className="flex justify-between text-xs text-white/75 dark:text-fg-muted"><span>Target {formatINR(target.earning)}</span><span className="tnum">{Math.min(100, Math.round((earned / target.earning) * 100))}%</span></div>
              <Progress value={earned} max={target.earning} tone="success" label="Earnings against target" />
            </div>
          )}
        </div>
        <Stat label="Paid" value={formatINR(paid)} sub={paid ? plural(payouts.filter((p) => !p.voidedAt).length, "payment") : "none yet"} icon={CheckCircle2} tone="success" />
        {overpaid > 0
          ? <Stat label="Overpaid" value={formatINR(overpaid)} sub="to be adjusted" icon={TriangleAlert} tone="danger" />
          : <Stat label="Due" value={formatINR(due)} sub={self ? "owed to you by the agency" : `owed to ${subject.name.split(" ")[0]}`} icon={HandCoins} tone="warning" />}
        <Stat label="Pipeline (estimate)" value={formatINR(isCurrent ? pipeline : 0)} sub={`${plural(appliedCount, "applied sale")}, if about 60% approve`} icon={Clock} tone="info" />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_1.4fr]">
        <Card>
          <CardHeader title="Earnings by card" description={`Which cards earn ${who} the most`} />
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
                    <Progress value={c.amount} max={maxCard} tone="success" label={`${c.label} share of earnings`} />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Approved sales" description={`Counted in ${monthLabel(month)} by approval date. Each line shows how the amount is worked out.`} />
          {approved.length === 0 ? (
            <CardBody><p className="text-sm text-fg-muted">No approved sales in this month.</p></CardBody>
          ) : (
            <>
              <ul className="divide-y divide-border">
                {approved.map((a) => (
                  <li key={a.id} className="flex items-start justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <Link href={`/leads/${a.lead.id}`} prefetch={false} className="inline-flex min-h-11 items-center font-medium hover:text-primary">{a.lead.name}</Link>
                      <p className="truncate text-xs text-fg-muted">{a.product.bank} {a.product.name} · approved {formatDate(a.decidedAt)}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted">
                        <Badge tone={a.source === "REPORT" ? "success" : "neutral"}>{a.source === "REPORT" ? "GroMo report" : "Entered manually"}</Badge>
                        {a.reference && <span>Ref <span className="font-mono">{a.reference}</span></span>}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="tnum font-semibold text-success">+{formatINR(subject.role === "ADMIN" ? 0 : a.agentPayout)}</p>
                      <p className="tnum text-xs whitespace-nowrap text-fg-muted">{formatINR(a.earning)} × {subject.role === "ADMIN" ? 0 : appliedSharePercent(a.earning, a.agentPayout)}%</p>
                    </div>
                  </li>
                ))}
              </ul>
              {count > approved.length && <p className="border-t border-border px-5 py-2 text-xs text-fg-muted">Showing the latest {LIST_LIMIT} of {formatNum(count)}. Totals above include all of them.</p>}
            </>
          )}
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader title="Payment history" description={`Payments recorded for ${monthLabel(month)}`} />
        {payouts.length === 0 ? (
          <CardBody><p className="text-sm text-fg-muted">No payments recorded for this month yet.</p></CardBody>
        ) : (
          <ul className="divide-y divide-border">
            {payouts.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                <div className="min-w-0">
                  <p className={p.voidedAt ? "text-fg-muted line-through" : undefined}>{formatDate(p.paidAt, true)}{p.note && <span className="text-fg-muted"> · {p.note}</span>}</p>
                  {p.voidedAt && <p className="text-xs text-danger">Voided {formatDate(p.voidedAt)}{p.voidReason && `: ${p.voidReason}`}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className={`tnum font-medium ${p.voidedAt ? "text-fg-muted line-through" : ""}`}>{formatINR(p.amount)}</span>
                  {isAdmin && !p.voidedAt && <VoidPayoutButton payoutId={p.id} amount={p.amount} name={subject.name} />}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

async function TeamEarnings({ user, month, months }: { user: CurrentUser; month: string; months: string[] }) {
  const ids = await visibleUserIds(user);
  const rows = await payoutSheet(month, ids);
  const isAdmin = user.role === "ADMIN";
  const t = rows.reduce(
    (s, r) => ({ approvals: s.approvals + r.approvals, gross: s.gross + r.gross, share: s.share + r.share, margin: s.margin + r.margin, paid: s.paid + r.paid, due: s.due + r.due, overpaid: s.overpaid + r.overpaid }),
    { approvals: 0, gross: 0, share: 0, margin: 0, paid: 0, due: 0, overpaid: 0 },
  );
  const balance = (r: { due: number; overpaid: number; direct?: boolean; carried?: number; paidLater?: number }) =>
    r.direct ? <span className="text-fg-muted">—</span> : (
      <span className="inline-flex flex-col items-end gap-1">
        {r.overpaid > 0 ? <Badge tone="danger">Overpaid {formatINR(r.overpaid)}</Badge>
          : r.due > 0 ? <Badge tone="warning">{formatINR(r.due)}</Badge>
          : <Badge tone="success">Clear</Badge>}
        {!!r.carried && (
          <span className={`text-xs ${r.carried > 0 ? "text-warning" : "text-danger"}`}>
            {r.carried > 0 ? `includes ${formatINR(r.carried)} from earlier months` : `after ${formatINR(-r.carried)} overpaid earlier`}
          </span>
        )}
        {!!r.paidLater && <span className="text-xs text-fg-muted">after {formatINR(r.paidLater)} paid for later months</span>}
      </span>
    );
  const nameCell = (r: (typeof rows)[number]) => (
    <Link href={`/earnings?month=${month}&agent=${r.userId}`} prefetch={false} className="flex min-h-11 min-w-0 items-center gap-2 font-medium hover:text-primary">
      <Avatar name={r.name} className="h-7 w-7 shrink-0 text-[11px]" />
      <span className="truncate">{r.name}</span>
      {!r.active && <Badge tone="muted">Inactive</Badge>}
    </Link>
  );

  return (
    <div className="animate-in">
      <PageHeader
        title={isAdmin ? "Earnings & payouts" : "Team earnings"}
        description={`${monthLabel(month)} · GroMo payouts for cards approved in this month, and each agent's share`}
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
        <Stat label="GroMo earnings" value={formatINR(t.gross)} sub={plural(t.approvals, "approval")} icon={BadgeIndianRupee} tone="primary" />
        <Stat label="Agent share" value={formatINR(t.share)} sub="payable to agents" icon={Wallet} tone="info" />
        <Stat label="Agency margin" value={formatINR(t.margin)} sub={t.gross ? `${Math.round((t.margin / t.gross) * 100)}% of GroMo earnings` : "GroMo earnings minus agent share"} icon={Landmark} tone="success" />
        <Stat label="Payout due" value={formatINR(t.due)} sub={t.overpaid > 0 ? `${formatINR(t.paid)} paid · ${formatINR(t.overpaid)} overpaid` : `${formatINR(t.paid)} paid`} icon={PiggyBank} tone="warning" />
      </div>

      <Card>
        <CardHeader title="Payouts by agent" description={isAdmin ? "Agent payout = GroMo earnings × share. Open an agent to see every sale and payment. Every payment is written to the audit log." : "Agent payout = GroMo earnings × share. Open an agent to see every sale. Payments are recorded by the admin."} />
        {rows.length === 0 ? (
          <EmptyState icon={Wallet} title="No agents yet" description="Add your team first. Earnings appear here as soon as a sale is approved." />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr>
                    <th scope="col">Agent</th>
                    <th scope="col" className="text-right">Approvals</th>
                    <th scope="col" className="text-right">GroMo earnings</th>
                    <th scope="col" className="text-right">Share</th>
                    <th scope="col" className="text-right">Agent payout</th>
                    <th scope="col" className="text-right">Margin</th>
                    <th scope="col" className="text-right">Paid</th>
                    <th scope="col" className="text-right">Due</th>
                    {isAdmin && <th scope="col"><span className="sr-only">Record payment</span></th>}
                  </tr>
                </thead>
                <tbody className="tnum">
                  {rows.map((r) => (
                    <tr key={r.userId}>
                      <td>{nameCell(r)}</td>
                      <td className="text-right">{formatNum(r.approvals)}</td>
                      <td className="text-right">{formatINR(r.gross)}</td>
                      <td className="text-right text-fg-muted">{r.direct ? "—" : `${r.payoutShare}%`}</td>
                      <td className="text-right font-medium">{formatINR(r.share)}{r.reversed > 0 && <span className="block text-xs font-normal text-danger">−{formatINR(r.reversed)} reversed</span>}</td>
                      <td className="text-right text-success">{formatINR(r.margin)}</td>
                      <td className="text-right text-fg-muted">{formatINR(r.paid)}</td>
                      <td className="text-right">{balance(r)}</td>
                      {isAdmin && <td className="text-right">{!r.direct && <PayButton userId={r.userId} name={r.name} month={month} due={r.due} />}</td>}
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
                    <td className="text-right">{formatINR(t.due)}{t.overpaid > 0 && <span className="block text-xs font-normal text-danger">{formatINR(t.overpaid)} overpaid</span>}</td>
                    {isAdmin && <td />}
                  </tr>
                </tfoot>
              </Table>
            </div>
            <ul className="divide-y divide-border md:hidden">
              {rows.map((r) => (
                <li key={r.userId} className="space-y-3 p-4">
                  <div className="flex items-center justify-between gap-3">
                    {nameCell(r)}
                    {isAdmin && !r.direct ? <PayButton userId={r.userId} name={r.name} month={month} due={r.due} /> : balance(r)}
                  </div>
                  <dl className="tnum grid grid-cols-3 gap-2 text-xs">
                    <div><dt className="text-fg-muted">Approvals</dt><dd className="font-medium text-fg">{r.approvals}</dd></div>
                    <div><dt className="text-fg-muted">GroMo</dt><dd className="font-medium text-fg">{formatINR(r.gross)}</dd></div>
                    <div><dt className="text-fg-muted">{r.direct ? "Agent" : `Agent (${r.payoutShare}%)`}</dt><dd className="font-medium text-fg">{formatINR(r.share)}{r.reversed > 0 && <span className="block font-normal text-danger">−{formatINR(r.reversed)} reversed</span>}</dd></div>
                    <div><dt className="text-fg-muted">Margin</dt><dd className="font-medium text-success">{formatINR(r.margin)}</dd></div>
                    <div><dt className="text-fg-muted">Paid</dt><dd className="font-medium text-fg">{formatINR(r.paid)}</dd></div>
                    <div><dt className="text-fg-muted">{r.overpaid > 0 ? "Overpaid" : "Due"}</dt><dd className={`font-medium ${r.overpaid > 0 ? "text-danger" : "text-warning"}`}>{formatINR(r.overpaid > 0 ? r.overpaid : r.due)}</dd></div>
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
