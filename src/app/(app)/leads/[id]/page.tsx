import Link from "next/link";
import { notFound } from "next/navigation";
import { AlarmClock, ArrowLeft, History } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManage, visibleUserIds } from "@/lib/access";
import { displayPhone } from "@/lib/leads";
import { aiEnabled } from "@/lib/ai";
import { formatDate, relativeTime } from "@/lib/format";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { cardMatchesFor, scopedLead } from "@/components/lead/data";
import { ProfileCard } from "@/components/lead/profile-card";
import { DetailLogCall } from "@/components/lead/detail-log-call";
import { CardSuggest, ScoreCard, type MatchView } from "@/components/lead/ai-panels";
import { SendLinkButton } from "@/components/lead/send-link-dialog";
import { Timeline, type TimelineItem } from "@/components/lead/timeline";

export const metadata = { title: "Lead" };

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const base = await scopedLead(user, id);
  if (!base) notFound();

  const manage = canManage(user);
  const linkOwner = user.role === "AGENT" ? user.id : base.assignedToId ?? user.id;
  const [lead, products, myLinks, templates, agents, matches] = await Promise.all([
    db.lead.findUniqueOrThrow({
      where: { id },
      include: {
        assignedTo: { select: { name: true } },
        activities: { orderBy: { createdAt: "desc" }, take: 60, include: { user: { select: { name: true } } } },
        sales: { orderBy: { sentAt: "desc" }, include: { product: { select: { name: true, bank: true } }, user: { select: { name: true } } } },
      },
    }),
    db.product.findMany({ where: { active: true }, orderBy: [{ bank: "asc" }, { name: "asc" }], select: { id: true, name: true, bank: true, defaultLink: true } }),
    db.productLink.findMany({ where: { userId: linkOwner }, select: { productId: true } }),
    db.template.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, name: true } }),
    manage
      ? visibleUserIds(user).then((ids) =>
          db.user.findMany({ where: { active: true, role: { in: ["AGENT", "TEAM_LEADER"] }, ...(ids ? { id: { in: ids } } : {}) }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
        )
      : Promise.resolve([]),
    cardMatchesFor(base),
  ]);

  const aiOn = aiEnabled();
  const linked = new Set(myLinks.map((l) => l.productId));
  const sendProducts = products
    .filter((p) => linked.has(p.id) || p.defaultLink)
    .map((p) => ({ id: p.id, label: `${p.bank} ${p.name}`, hasLink: linked.has(p.id) }));
  const matchView: MatchView[] = matches.map((m) => ({
    id: m.card.id, name: m.card.name, bank: m.card.bank, fit: m.fit, commission: m.card.commission, ltf: m.card.ltf,
    annualFee: m.card.annualFee, eligible: m.eligible, reasons: m.reasons, blockers: m.blockers,
  }));
  const bestId = matchView.find((m) => m.eligible)?.id;
  const sendProps = { leadId: lead.id, products: sendProducts, templates, aiOn, dnc: lead.dnc };

  const timeline: TimelineItem[] = [
    ...lead.activities.map((a) => ({ kind: "activity" as const, id: a.id, type: a.type, outcome: a.outcome, note: a.note, at: a.createdAt, by: a.user.name })),
    ...lead.sales.map((s) => ({ kind: "sale" as const, id: s.id, status: s.status, product: `${s.product.bank} ${s.product.name}`, earning: s.earning, at: s.decidedAt ?? s.appliedAt ?? s.sentAt, by: s.user.name, reference: s.reference })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  const due = lead.nextFollowUpAt;
  const overdue = due && due <= new Date();

  return (
    <div className="animate-in">
      <div className="mb-4 flex items-center justify-between gap-3">
        <Link href="/leads" className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm text-fg-muted hover:bg-surface-2 hover:text-fg">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Leads
        </Link>
        {due && (
          <p className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-medium ${overdue ? "bg-danger-soft text-danger" : "bg-primary-soft text-primary"}`}>
            <AlarmClock className="h-3.5 w-3.5" aria-hidden /> Follow-up {overdue ? "due" : ""} {formatDate(due, true)} · {relativeTime(due)}
          </p>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[320px_minmax(0,1fr)_340px]">
        <div className="order-1 space-y-5 lg:order-none lg:col-start-2 lg:row-start-1 xl:col-start-1">
          <ProfileCard
            role={user.role}
            canManage={manage}
            agents={agents}
            lead={{
              id: lead.id, name: lead.name, phone: displayPhone(user, lead), city: lead.city, monthlyIncome: lead.monthlyIncome,
              employment: lead.employment, cibil: lead.cibil, age: lead.age, existingCards: lead.existingCards, source: lead.source,
              consent: lead.consent, consentAt: lead.consentAt?.toISOString() ?? null, dnc: lead.dnc, status: lead.status,
              score: lead.score, scoreLabel: lead.scoreLabel, assignedToId: lead.assignedToId, assignedToName: lead.assignedTo?.name ?? null,
              createdAt: lead.createdAt.toISOString(),
            }}
          />
          <div className="hidden xl:block">
            <ScoreCard leadId={lead.id} score={lead.score} label={lead.scoreLabel} reason={lead.scoreReason} aiOn={aiOn} />
          </div>
        </div>

        <div className="order-3 space-y-5 lg:order-none lg:col-start-1 lg:row-span-2 lg:row-start-1 xl:col-start-2">
          <DetailLogCall leadId={lead.id} status={lead.status} aiOn={aiOn} />
          <Card>
            <CardHeader title={<span className="flex items-center gap-2"><History className="h-4 w-4 text-fg-muted" /> Timeline</span>} description={`${lead.callAttempts} call ${lead.callAttempts === 1 ? "attempt" : "attempts"} · ${lead.sales.length} ${lead.sales.length === 1 ? "link" : "links"} sent`} />
            <CardBody><Timeline items={timeline} /></CardBody>
          </Card>
        </div>

        <div className="order-2 space-y-5 lg:order-none lg:col-start-2 xl:col-start-3 xl:row-start-1">
          <SendLinkButton {...sendProps} defaultProductId={bestId} />
          <CardSuggest leadId={lead.id} matches={matchView} aiOn={aiOn} send={sendProps} />
          <div className="xl:hidden">
            <ScoreCard leadId={lead.id} score={lead.score} label={lead.scoreLabel} reason={lead.scoreReason} aiOn={aiOn} />
          </div>
        </div>
      </div>
    </div>
  );
}
