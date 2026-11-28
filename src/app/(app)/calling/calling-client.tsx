"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { AlarmClock, Briefcase, CalendarClock, CheckCircle2, CreditCard, ExternalLink, Gauge, IndianRupee, MapPin, MessageCircle, PartyPopper, Phone, SkipForward, Sparkles, StickyNote } from "lucide-react";
import { Card, CardBody } from "@/components/ui/card";
import { Badge, ScoreBadge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { Avatar, EmptyState, Progress } from "@/components/ui/misc";
import { CALL_OUTCOME_LABEL, EMPLOYMENT_LABEL, LEAD_STATUS_LABEL, LEAD_STATUS_TONE, type CallOutcome, type Employment, type LeadStatus } from "@/lib/constants";
import { formatDate, formatINR, plural, relativeTime } from "@/lib/format";
import { LogCallForm } from "@/components/lead/log-call-form";
import { saveAndNextAction } from "@/components/lead/actions";
import type { CallingLead } from "@/components/lead/serialize";
import { SendLinkButton } from "@/components/lead/send-link-dialog";
import { ObjectionHelp } from "@/components/lead/objection-help";
import { ConsentGate } from "@/components/lead/consent-gate";

type ProgressT = { calls: number; connected: number; target: number };

type SendOptions = { products: { id: string; label: string; hasLink: boolean }[]; templates: { id: string; name: string }[] };

export function CallingClient({ initialLead, initialProgress, initialRemaining, aiOn, agentName, products, templates }: { initialLead: CallingLead | null; initialProgress: ProgressT; initialRemaining: number; aiOn: boolean; agentName: string } & SendOptions) {
  const [lead, setLead] = useState(initialLead);
  const [progress, setProgress] = useState(initialProgress);
  const [done, setDone] = useState(0);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const handled = useRef<string[]>([]);
  const busy = useRef(false);
  // After "Call" opens the phone app, coming back to this tab jumps straight to "How did the call go?".
  const calledId = useRef<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const [justCalled, setJustCalled] = useState(false);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !calledId.current || calledId.current !== lead?.id) return;
      calledId.current = null;
      setJustCalled(true);
      logRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [lead?.id]);
  const markCalled = () => { if (lead) calledId.current = lead.id; };

  const advance = useCallback(
    async (input: Parameters<typeof saveAndNextAction>[0], skipId?: string) => {
      if (busy.current) return false; // a save or skip is already on its way
      busy.current = true;
      try {
        const exclude = [...skipped, ...(skipId ? [skipId] : [])];
        const current = lead?.id;
        const r = await saveAndNextAction(input, [...exclude, ...handled.current, ...(current ? [current] : [])]);
        if (!r.ok) { toast.error(r.error); return false; }
        if (skipId) setSkipped(exclude);
        else if (current) handled.current.push(current);
        if (input) { setDone((d) => d + 1); toast.success(r.data.next ? "Saved. Next lead loaded." : "Saved."); }
        setLead(r.data.next);
        setJustCalled(false);
        setProgress(r.data.progress);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return true;
      } finally {
        busy.current = false;
      }
    },
    [lead, skipped],
  );

  const skip = useCallback(() => {
    if (!lead) return;
    start(async () => { await advance(null, lead.id); });
  }, [lead, advance]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key.toLowerCase() === "n" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); skip(); }
      // The dial route answers with a tel: redirect, so this must be a real navigation, not a client route change.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      if (e.key.toLowerCase() === "c" && lead && lead.consent && !e.metaKey && !e.ctrlKey) { e.preventDefault(); window.location.href = `/api/leads/${lead.id}/dial?via=tel`; }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [skip, lead]);

  const remaining = Math.max(0, initialRemaining - done - skipped.length);

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-5">
        {!lead ? (
          <Card>
            <EmptyState
              icon={PartyPopper}
              title="Queue cleared. Well done."
              description={skipped.length ? `You skipped ${plural(skipped.length, "lead")}. Refresh the page to bring them back.` : "No leads to call right now. New leads appear here as soon as they are assigned to you. You can also add a lead yourself."}
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Link href="/followups?tab=upcoming" className={buttonClass("outline")}>Upcoming follow-ups</Link>
                  <Link href="/leads/new" className={buttonClass("outline")}>Add a lead</Link>
                </div>
              }
            />
          </Card>
        ) : (
          <div key={lead.id} className="animate-in space-y-5">
            <Card className="overflow-hidden">
              <div className="flex items-start gap-3 p-5">
                <Avatar name={lead.name} className="h-12 w-12 text-sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start gap-2">
                    <h2 className="min-w-0 flex-1 text-xl font-semibold tracking-tight break-words">{lead.name}</h2>
                    <Link href={`/leads/${lead.id}`} className="-mt-1.5 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-fg-subtle hover:bg-surface-2 hover:text-fg" aria-label="Open full lead" target="_blank">
                      <ExternalLink className="h-4 w-4" />
                    </Link>
                  </div>
                  <p className="tnum text-sm text-fg-muted">{lead.phone}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5 [&>*]:max-w-full [&>*]:whitespace-normal">
                    <Badge tone={LEAD_STATUS_TONE[lead.status as LeadStatus] ?? "neutral"}>{LEAD_STATUS_LABEL[lead.status as LeadStatus] ?? lead.status}</Badge>
                    <ScoreBadge label={lead.scoreLabel} score={lead.score} />
                    {lead.nextFollowUpAt && new Date(lead.nextFollowUpAt) <= new Date() && (
                      <Badge tone="danger"><AlarmClock className="h-3 w-3" /> Follow-up due {relativeTime(lead.nextFollowUpAt)}</Badge>
                    )}
                    {lead.nextFollowUpAt && new Date(lead.nextFollowUpAt) > new Date() && (
                      <Badge tone="info"><CalendarClock className="h-3 w-3" /> Follow-up {formatDate(lead.nextFollowUpAt, true)}</Badge>
                    )}
                    {lead.callAttempts > 0 && <Badge>{plural(lead.callAttempts, "call attempt")}</Badge>}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-border px-5 py-4 text-sm sm:grid-cols-4">
                <Info icon={MapPin} label="City" value={lead.city} />
                <Info icon={IndianRupee} label="Income" value={lead.monthlyIncome != null ? formatINR(lead.monthlyIncome) : null} />
                <Info icon={Briefcase} label="Employment" value={lead.employment ? EMPLOYMENT_LABEL[lead.employment as Employment] : null} />
                <Info icon={Gauge} label="CIBIL" value={lead.cibil} />
              </div>
              {(lead.lastNote || lead.scoreReason) && (
                <div className="space-y-2 border-t border-border px-5 py-4 text-[13px]">
                  {lead.lastNote && (
                    <p className="flex gap-2 text-fg"><StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden />
                      <span className="min-w-0 break-words"><span className="text-fg-muted">Last note{lead.lastContactAt ? ` (${relativeTime(lead.lastContactAt)})` : ""}{lead.lastOutcome ? ` · ${CALL_OUTCOME_LABEL[lead.lastOutcome as CallOutcome] ?? ""}` : ""}: </span>{lead.lastNote}</span>
                    </p>
                  )}
                  {lead.scoreReason && <p className="flex gap-2 text-fg-muted"><Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />{lead.scoreReason}</p>}
                </div>
              )}
              <div className="border-t border-border bg-surface-2/50 p-4">
                {lead.consent ? (
                  <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2">
                    <a href={`/api/leads/${lead.id}/dial?via=tel`} onClick={markCalled} className={buttonClass("success", "lg", "w-full")}>
                      <Phone className="h-4 w-4" aria-hidden /> Call <kbd className="hidden rounded border border-current/30 px-1 font-mono text-[10px] opacity-70 lg:inline">C</kbd>
                    </a>
                    <a href={`/api/leads/${lead.id}/dial?via=wa`} target="_blank" rel="noopener noreferrer" className={buttonClass("outline", "lg", "w-full")}>
                      <MessageCircle className="h-4 w-4 text-success" aria-hidden /> WhatsApp
                    </a>
                    <Button variant="ghost" size="lg" onClick={skip} loading={pending} aria-label="Skip lead">
                      {!pending && <SkipForward className="h-4 w-4" aria-hidden />} <span className="hidden sm:inline">Skip</span>
                      <kbd className="hidden rounded border border-current/30 px-1 font-mono text-[10px] opacity-70 lg:inline">N</kbd>
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <ConsentGate leadId={lead.id} compact onRecorded={() => setLead((l) => (l ? { ...l, consent: true } : l))} />
                    <Button variant="ghost" className="w-full" onClick={skip} loading={pending}>
                      {!pending && <SkipForward className="h-4 w-4" aria-hidden />} Skip this lead
                    </Button>
                  </div>
                )}
              </div>
            </Card>

            {lead.suggestion ? (
              <Card>
                <CardBody className="pt-5">
                  <p className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-accent"><Sparkles className="h-3.5 w-3.5" aria-hidden /> Suggested card to pitch</p>
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                    <p className="flex min-w-0 items-center gap-2 font-medium"><CreditCard className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden /><span className="min-w-0 break-words">{lead.suggestion.bank} {lead.suggestion.name}</span></p>
                    {lead.suggestion.youEarn != null ? (
                      <p className="tnum text-sm text-fg-muted"><span className="font-semibold text-success">You earn {formatINR(lead.suggestion.youEarn)}</span> ({lead.suggestion.sharePercent}% of {formatINR(lead.suggestion.commission)})</p>
                    ) : (
                      <p className="tnum text-sm text-fg-muted"><span className="font-semibold text-success">{formatINR(lead.suggestion.commission)}</span> GroMo payout</p>
                    )}
                  </div>
                  <p className="mt-2 rounded-xl bg-surface-2 px-3 py-2.5 text-[13px] text-fg">
                    &ldquo;Hello {lead.name.split(" ")[0]}, this is {agentName}. Based on your profile, the {lead.suggestion.bank} {lead.suggestion.name} card looks like a good fit for you{lead.suggestion.ltf ? ", and it is lifetime free" : ""}. Do you have two minutes to talk?&rdquo;
                  </p>
                  <p className="mt-2 text-xs text-fg-muted">Fit {lead.suggestion.fit}%{lead.suggestion.reasons.length ? ` · ${lead.suggestion.reasons.join(" · ")}` : ""}</p>
                  {lead.sentProductIds.includes(lead.suggestion.id) && (
                    <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-success"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Link already sent for this card. Sending again records a reminder.</p>
                  )}
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <div>
                      <SendLinkButton
                        leadId={lead.id}
                        products={products}
                        templates={templates}
                        aiOn={aiOn}
                        dnc={!lead.consent}
                        defaultProductId={products.some((p) => p.id === lead.suggestion?.id) ? lead.suggestion.id : undefined}
                        size="md"
                        label={lead.sentProductIds.includes(lead.suggestion.id) ? "Send link again" : "Send GroMo link"}
                        onSent={(pid) => setLead((l) => (l && !l.sentProductIds.includes(pid) ? { ...l, sentProductIds: [...l.sentProductIds, pid], status: ["NEW", "CALLED", "INTERESTED", "NOT_INTERESTED"].includes(l.status) ? "LINK_SENT" : l.status } : l))}
                      />
                    </div>
                    <ObjectionHelp aiOn={aiOn} productId={lead.suggestion.id} cardLabel={`${lead.suggestion.bank} ${lead.suggestion.name}`} className="w-full" />
                  </div>
                </CardBody>
              </Card>
            ) : (
              <Card>
                <CardBody className="pt-5">
                  <p className="text-[13px] text-fg-muted">No card looks eligible yet. Ask about income and CIBIL, save them in the note, and a suggestion will appear.</p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <div><SendLinkButton leadId={lead.id} products={products} templates={templates} aiOn={aiOn} dnc={!lead.consent} size="md" variant="outline" onSent={(pid) => setLead((l) => (l ? { ...l, sentProductIds: [...l.sentProductIds, pid] } : l))} /></div>
                    <ObjectionHelp aiOn={aiOn} className="w-full" />
                  </div>
                </CardBody>
              </Card>
            )}

            <div ref={logRef} className="scroll-mt-4">
            <Card>
              <CardBody className="pt-5">
                <h2 className={`mb-3 text-base font-semibold ${justCalled ? "text-primary" : ""}`}>How did the call go?</h2>
                <LogCallForm
                  leadId={lead.id}
                  status={lead.status}
                  aiOn={aiOn}
                  shortcuts
                  submitLabel="Save & next"
                  requireOutcome
                  onSubmit={(input) => advance(input)}
                />
              </CardBody>
            </Card>
            </div>
          </div>
        )}
      </div>

      <aside className="space-y-4 lg:sticky lg:top-8 lg:self-start">
        <Card>
          <CardBody className="space-y-4 pt-5">
            <div>
              <div className="mb-2 flex items-baseline justify-between">
                <p className="text-[13px] font-medium text-fg-muted">Calls today</p>
                <p className="tnum text-sm"><span className="text-xl font-semibold text-fg">{progress.calls}</span><span className="text-fg-subtle"> / {progress.target}</span></p>
              </div>
              <Progress label="Calls today against target" value={progress.calls} max={progress.target} tone={progress.calls >= progress.target ? "success" : "primary"} />
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <MiniStat label="Connected" value={progress.connected} />
              <MiniStat label="This session" value={done} />
              <MiniStat label="In queue" value={remaining} />
            </div>
            <p className="text-xs text-fg-subtle">
              {progress.calls >= progress.target ? "Target reached. Extra calls move you up the leaderboard." : `${plural(progress.target - progress.calls, "more call")} to reach today's target.`}
            </p>
          </CardBody>
        </Card>
        <Card className="hidden lg:block">
          <CardBody className="pt-5 text-[13px] text-fg-muted">
            <p className="mb-2 font-medium text-fg">Keyboard shortcuts</p>
            <ul className="space-y-1.5">
              <li className="flex justify-between"><span>Select call result</span><kbd className="rounded border border-border px-1.5 font-mono text-[11px]">1–6</kbd></li>
              <li className="flex justify-between"><span>Call lead</span><kbd className="rounded border border-border px-1.5 font-mono text-[11px]">C</kbd></li>
              <li className="flex justify-between"><span>Skip to next lead</span><kbd className="rounded border border-border px-1.5 font-mono text-[11px]">N</kbd></li>
              <li className="flex justify-between"><span>Save & next</span><kbd className="rounded border border-border px-1.5 font-mono text-[11px]">⌘/Ctrl + Enter</kbd></li>
            </ul>
          </CardBody>
        </Card>
      </aside>
    </div>
  );
}

function Info({ icon: Icon, label, value }: { icon: typeof MapPin; label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-1 text-xs text-fg-subtle"><Icon className="h-3 w-3" />{label}</p>
      <p className="tnum font-medium break-words">{value ?? "—"}</p>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-0 rounded-xl bg-surface-2 px-1.5 py-2.5">
      <p className="tnum text-lg font-semibold">{value}</p>
      <p className="text-[11px] leading-tight break-words text-fg-muted">{label}</p>
    </div>
  );
}
