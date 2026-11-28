"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, CreditCard, Flame, Send, Sparkles, TriangleAlert } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge, ScoreBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Progress } from "@/components/ui/misc";
import { formatINR, plural } from "@/lib/format";
import { computeAgentPayout } from "@/lib/sales-core";
import { ObjectionHelp } from "./objection-help";
import { aiPitchAction, aiScoreAction } from "./actions";
import { SendLinkDialog, type SendLinkProps } from "./send-link-dialog";

export type MatchView = {
  id: string;
  name: string;
  bank: string;
  fit: number;
  commission: number;
  ltf: boolean;
  annualFee: number;
  eligible: boolean;
  reasons: string[];
  blockers: string[];
};

export function ScoreCard({ leadId, score, label, reason, aiOn }: { leadId: string; score: number | null; label: string | null; reason: string | null; aiOn: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [next, setNext] = useState<string | null>(null);
  const nextRef = useRef<HTMLParagraphElement>(null);
  const reasons = (reason ?? "").split(" · ").filter(Boolean);
  return (
    <Card>
      <CardHeader
        title={<span className="flex items-center gap-2"><Flame className="h-4 w-4 text-danger" /> Lead score</span>}
        description="How likely this lead is to convert"
        action={
          <Button
            size="sm"
            variant="ghost"
            className="text-accent hover:bg-accent-soft hover:text-accent"
            loading={pending}
            onClick={() =>
              start(async () => {
                const r = await aiScoreAction(leadId);
                if (!r.ok) return void toast.error(r.error);
                setNext(r.data.nextAction || null);
                if (r.data.nextAction) requestAnimationFrame(() => nextRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
                toast.success(r.data.ai ? "AI updated the score" : "Score recalculated");
                router.refresh();
              })
            }
          >
            {!pending && <Sparkles className="h-3.5 w-3.5" />} {aiOn ? "Check with AI" : "Recalculate"}
          </Button>
        }
      />
      <CardBody>
        <div className="mb-3 flex items-center gap-3">
          <span className="tnum text-3xl font-semibold tracking-tight">{score ?? "—"}</span>
          <ScoreBadge label={label} />
        </div>
        <Progress label="Lead score" value={score ?? 0} max={100} tone={label === "HOT" ? "success" : label === "WARM" ? "warning" : "primary"} />
        {reasons.length > 0 && (
          <ul className="mt-3 space-y-1.5 text-[13px] text-fg-muted">
            {reasons.map((r) => <li key={r} className="flex gap-2"><span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-fg-subtle" />{r}</li>)}
          </ul>
        )}
        {next && <p ref={nextRef} className="mt-3 scroll-mb-28 rounded-xl bg-accent-soft px-3 py-2 text-[13px] text-accent"><b>Next step:</b> {next}</p>}
      </CardBody>
    </Card>
  );
}

/**
 * `payoutShare` is the viewer's own share % when the viewer is an agent: they then see
 * "You earn ₹1,400 (70% of ₹2,000)". Managers (no share passed) see the full GroMo payout.
 */
export function CardSuggest({ leadId, matches, aiOn, send, payoutShare }: { leadId: string; matches: MatchView[]; aiOn: boolean; send: Omit<SendLinkProps, "open" | "onClose" | "defaultProductId">; payoutShare?: number | null }) {
  const [pending, start] = useTransition();
  const [lang, setLang] = useState("English");
  const [pitch, setPitch] = useState<{ bestCardId: string; why: string; pitch: string; caution: string | null; backupCardId: string | null; ai: boolean } | null>(null);
  const [showBlocked, setShowBlocked] = useState(false);
  const [sendFor, setSendFor] = useState<string | null>(null);
  const pitchRef = useRef<HTMLDivElement>(null);
  const eligible = matches.filter((m) => m.eligible);
  const blocked = matches.filter((m) => !m.eligible);
  const top = pitch ? [...eligible].sort((a, b) => Number(b.id === pitch.bestCardId) - Number(a.id === pitch.bestCardId)).slice(0, 3) : eligible.slice(0, 3);

  return (
    <Card>
      <CardHeader
        title={<span className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-accent" /> Card suggestions</span>}
        description={payoutShare != null ? "Ranked by approval chance and your earning" : "Ranked by approval chance and commission"}
      />
      <CardBody className="space-y-3">
        {eligible.length === 0 ? (
          <p className="rounded-xl bg-warning-soft px-3 py-2.5 text-[13px] text-warning">
            No card looks eligible for this profile. Check income and CIBIL, or pitch a secured (FD-backed) card.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-30 max-w-full flex-none">
                <Select aria-label="Pitch language" value={lang} onChange={(e) => setLang(e.target.value)}>
                  <option>English</option><option>Hinglish</option><option>Hindi</option>
                </Select>
              </div>
              <Button
                variant="secondary"
                className="min-w-0 flex-1 basis-36"
                loading={pending}
                onClick={() =>
                  start(async () => {
                    const r = await aiPitchAction(leadId, lang);
                    if (!r.ok) return void toast.error(r.error);
                    setPitch(r.data);
                    requestAnimationFrame(() => pitchRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
                  })
                }
              >
                {!pending && <Sparkles className="h-3.5 w-3.5 text-accent" />} {aiOn ? "Write pitch with AI" : "Write pitch"}
              </Button>
            </div>
            {pitch && (
              <div ref={pitchRef} aria-live="polite" className="animate-in scroll-mb-28 rounded-xl border border-accent/30 bg-accent-soft p-3 text-[13px]">
                <p className="font-medium text-accent">Say this:</p>
                <p className="mt-0.5 text-fg">&ldquo;{pitch.pitch}&rdquo;</p>
                <p className="mt-2 text-fg-muted">{pitch.why}</p>
                {pitch.caution && <p className="mt-2 flex gap-1.5 text-warning"><TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />{pitch.caution}</p>}
              </div>
            )}
            <ul className="space-y-2">
              {top.map((m, i) => (
                <li key={m.id} className="rounded-xl border border-border p-3">
                  <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="flex items-start gap-1.5 text-sm font-medium">
                        <CreditCard className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-subtle" />
                        <span className="min-w-0 break-words">{m.bank} {m.name}</span>
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {(pitch ? m.id === pitch.bestCardId : i === 0) && <Badge tone="success">Best fit</Badge>}
                        {m.ltf ? <Badge tone="info">Lifetime free</Badge> : <Badge>Fee {formatINR(m.annualFee)}</Badge>}
                      </div>
                    </div>
                    <div className="ml-auto text-right">
                      {payoutShare != null ? (
                        <>
                          <p className="tnum text-sm font-semibold text-success">You earn {formatINR(computeAgentPayout(m.commission, payoutShare))}</p>
                          <p className="tnum text-[11px] text-fg-subtle">{payoutShare}% of {formatINR(m.commission)} · Fit {m.fit}%</p>
                        </>
                      ) : (
                        <>
                          <p className="tnum text-sm font-semibold text-success">{formatINR(m.commission)}</p>
                          <p className="tnum text-[11px] text-fg-subtle">GroMo payout · Fit {m.fit}%</p>
                        </>
                      )}
                    </div>
                  </div>
                  {m.reasons.length > 0 && <p className="mt-2 text-xs text-fg-muted">{m.reasons.join(" · ")}</p>}
                  <Button variant="outline" className="mt-2.5 w-full" onClick={() => setSendFor(m.id)} disabled={send.dnc}>
                    <Send className="h-3.5 w-3.5" /> Send this link
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
        {blocked.length > 0 && (
          <div>
            <button type="button" onClick={() => setShowBlocked(!showBlocked)} className="flex min-h-11 cursor-pointer items-center gap-1 text-[13px] text-fg-muted hover:text-fg md:min-h-9" aria-expanded={showBlocked}>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showBlocked ? "rotate-180" : ""}`} aria-hidden /> {plural(blocked.length, "card")} not eligible
            </button>
            {showBlocked && (
              <ul className="mt-2 space-y-1.5 text-xs">
                {blocked.map((m) => (
                  <li key={m.id} className="flex flex-wrap justify-between gap-x-2 gap-y-0.5 rounded-lg bg-surface-2 px-2.5 py-1.5">
                    <span className="min-w-0 font-medium break-words text-fg-muted">{m.bank} {m.name}</span>
                    <span className="text-danger">{m.blockers[0]}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <ObjectionHelp aiOn={aiOn} productId={(pitch ? pitch.bestCardId : top[0]?.id) ?? null} cardLabel={top[0] ? `${top[0].bank} ${top[0].name}` : null} className="w-full" />
      </CardBody>
      <SendLinkDialog {...send} open={!!sendFor} defaultProductId={sendFor ?? undefined} onClose={() => setSendFor(null)} />
    </Card>
  );
}
