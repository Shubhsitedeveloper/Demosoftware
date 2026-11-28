import { notFound } from "next/navigation";
import { AlarmClock, History, ShieldAlert } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManage, visibleUserIds } from "@/lib/access";
import { contactBlock, displayPhone } from "@/lib/leads";
import { maskPhone } from "@/lib/phone";
import { aiEnabled } from "@/lib/ai";
import { formatDate, plural, relativeTime } from "@/lib/format";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { BackLink } from "@/components/ui/misc";
import { cardMatchesFor, scopedLead } from "@/components/lead/data";
import { ProfileCard } from "@/components/lead/profile-card";
import { DetailLogCall } from "@/components/lead/detail-log-call";
import { CardSuggest, ScoreCard, type MatchView } from "@/components/lead/ai-panels";
import { SendLinkButton } from "@/components/lead/send-link-dialog";
import { Timeline, type TimelineItem } from "@/components/lead/timeline";
import { phoneStartsCollapsed, timelineLimit, timelineWindow } from "@/components/lead/timeline-window";

export const metadata = { title: "Lead" };

const BLOCKED: Record<string, string> = {
  dnc: "Not opened: this customer is on the Do-Not-Call list.",
  consent: "Not opened: there is no consent on record for this customer. Record their consent on the profile first.",
  limit: "Not opened: you have reached the hourly limit for calls and WhatsApp. Please try again in a little while.",
  unreadable: "Not opened: this number could not be read. Ask your admin to check the encryption key.",
};

export default async function LeadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ blocked?: string; history?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const { blocked, history } = await searchParams;
  const limit = timelineLimit(history);
  const base = await scopedLead(user, id);
  if (!base) notFound();

  const manage = canManage(user);
  const linkOwner = user.role === "AGENT" ? user.id : base.assignedToId ?? user.id;
  const [lead, products, myLinks, templates, agents, matches] = await Promise.all([
    db.lead.findUniqueOrThrow({
      where: { id },
      include: {
        assignedTo: { select: { name: true } },
        // One extra activity tells the timeline whether older entries exist. Sales are few per lead and are placed by
        // their latest date (decided, applied or sent), so all of them are read to keep the order exact.
        activities: { orderBy: { createdAt: "desc" }, take: limit + 1, include: { user: { select: { name: true } } } },
        sales: { orderBy: { sentAt: "desc" }, include: { product: { select: { name: true, bank: true } }, user: { select: { name: true } } } },
        _count: { select: { sales: true, activities: { where: { type: "CALL" } } } },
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

  const timeline = timelineWindow<TimelineItem>([
    ...lead.activities.map((a) => ({ kind: "activity" as const, id: a.id, type: a.type, outcome: a.outcome, note: a.note, at: a.createdAt, by: a.user.name })),
    ...lead.sales.map((s) => ({ kind: "sale" as const, id: s.id, status: s.status, product: `${s.product.bank} ${s.product.name}`, earning: s.earning, at: s.decidedAt ?? s.appliedAt ?? s.sentAt, by: s.user.name, reference: s.reference })),
  ], limit);

  // An unreadable number must not take the page down.
  let phone: string;
  try { phone = displayPhone(user, lead); } catch { phone = `${maskPhone(lead.phoneLast4)} (unavailable)`; }
  const blockedMsg = blocked ? BLOCKED[blocked] : undefined;
  const contactNote = blockedMsg ? null : contactBlock(lead);
  const callCount = Math.max(lead.callAttempts, lead._count.activities);

  const due = lead.nextFollowUpAt;
  const overdue = due && due <= new Date();

  return (
    <div className="animate-in">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <BackLink href="/leads">Leads</BackLink>
        {due && (
          <p className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-medium ${overdue ? "bg-danger-soft text-danger" : "bg-primary-soft text-primary"}`}>
            <AlarmClock className="h-3.5 w-3.5" aria-hidden /> Follow-up {overdue ? "due" : ""} {formatDate(due, true)} · {relativeTime(due)}
          </p>
        )}
      </div>

      {(blockedMsg || contactNote) && (
        <p className={`mb-4 flex items-start gap-2 rounded-2xl px-4 py-3 text-sm ${blockedMsg ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning"}`} role={blockedMsg ? "alert" : "status"}>
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{blockedMsg ?? `${contactNote} Calling and WhatsApp are locked for this lead.`}</span>
        </p>
      )}

      {/* Mobile order: profile, log call, send link + cards, timeline. Desktop keeps the three-column layout. */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[320px_minmax(0,1fr)_340px]">
        <div className="order-1 min-w-0 space-y-5 lg:order-none lg:col-start-2 lg:row-start-1 xl:col-start-1">
          <ProfileCard
            role={user.role}
            canManage={manage}
            agents={agents}
            lead={{
              id: lead.id, name: lead.name, phone, city: lead.city, monthlyIncome: lead.monthlyIncome,
              employment: lead.employment, cibil: lead.cibil, age: lead.age, existingCards: lead.existingCards, source: lead.source,
              consent: lead.consent, consentAt: lead.consentAt?.toISOString() ?? null, consentSource: lead.consentSource, dnc: lead.dnc, status: lead.status,
              score: lead.score, scoreLabel: lead.scoreLabel, assignedToId: lead.assignedToId, assignedToName: lead.assignedTo?.name ?? null,
              createdAt: lead.createdAt.toISOString(),
            }}
          />
          <div className="hidden xl:block">
            <ScoreCard leadId={lead.id} score={lead.score} label={lead.scoreLabel} reason={lead.scoreReason} aiOn={aiOn} />
          </div>
        </div>

        <div className="max-lg:contents lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:space-y-5 xl:col-start-2">
          <div className="order-2 min-w-0 lg:order-none">
            <DetailLogCall leadId={lead.id} status={lead.status} aiOn={aiOn} />
          </div>
          <Card className="order-4 lg:order-none">
            <CardHeader title={<span className="flex items-center gap-2"><History className="h-4 w-4 text-fg-muted" /> Timeline</span>} description={`${plural(callCount, "call")} logged · ${plural(lead._count.sales, "link")} sent`} />
            <CardBody>
              <Timeline
                items={timeline.shown}
                olderHref={timeline.nextLimit ? `/leads/${lead.id}?history=${timeline.nextLimit}` : undefined}
                capped={timeline.hasOlder && !timeline.nextLimit}
                phoneCollapsed={phoneStartsCollapsed(timeline.shown.length, limit)}
              />
            </CardBody>
          </Card>
        </div>

        <div className="order-3 min-w-0 space-y-5 lg:order-none lg:col-start-2 xl:col-start-3 xl:row-start-1">
          <SendLinkButton {...sendProps} defaultProductId={bestId} />
          <CardSuggest leadId={lead.id} matches={matchView} aiOn={aiOn} send={sendProps} payoutShare={user.role === "AGENT" ? user.payoutShare : null} />
          <div className="xl:hidden">
            <ScoreCard leadId={lead.id} score={lead.score} label={lead.scoreLabel} reason={lead.scoreReason} aiOn={aiOn} />
          </div>
        </div>
      </div>
    </div>
  );
}
