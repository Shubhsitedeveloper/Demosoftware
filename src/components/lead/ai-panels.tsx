"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, CreditCard, Flame, Send, Sparkles, TriangleAlert } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge, ScoreBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/misc";
import { formatINR } from "@/lib/format";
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
        <Progress value={score ?? 0} max={100} tone={label === "HOT" ? "success" : label === "WARM" ? "warning" : "primary"} />
        {reasons.length > 0 && (
          <ul className="mt-3 space-y-1.5 text-[13px] text-fg-muted">
            {reasons.map((r) => <li key={r} className="flex gap-2"><span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-fg-subtle" />{r}</li>)}
          </ul>
        )}
        {next && <p className="mt-3 rounded-xl bg-accent-soft px-3 py-2 text-[13px] text-accent"><b>Next step:</b> {next}</p>}
      </CardBody>
    </Card>
  );
}

export function CardSuggest({ leadId, matches, aiOn, send }: { leadId: string; matches: MatchView[]; aiOn: boolean; send: Omit<SendLinkProps, "open" | "onClose" | "defaultProductId"> }) {
  const [pending, start] = useTransition();
  const [lang, setLang] = useState("English");
  const [pitch, setPitch] = useState<{ bestCardId: string; why: string; pitch: string; caution: string | null; backupCardId: string | null; ai: boolean } | null>(null);
  const [showBlocked, setShowBlocked] = useState(false);
  const [sendFor, setSendFor] = useState<string | null>(null);
  const eligible = matches.filter((m) => m.eligible);
  const blocked = matches.filter((m) => !m.eligible);
  const top = pitch ? [...eligible].sort((a, b) => Number(b.id === pitch.bestCardId) - Number(a.id === pitch.bestCardId)).slice(0, 3) : eligible.slice(0, 3);

  return (
    <Card>
      <CardHeader
        title={<span className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-accent" /> Card suggestions</span>}
        description="Ranked by eligibility and commission"
      />
      <CardBody className="space-y-3">
        {eligible.length === 0 ? (
          <p className="rounded-xl bg-warning-soft px-3 py-2.5 text-[13px] text-warning">
            No card looks eligible for this profile. Check income and CIBIL, or pitch a secured (FD-backed) card.
          </p>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <select
                aria-label="Language"
                value={lang}
                onChange={(e) => setLang(e.target.value)}
                className="h-10 rounded-lg border border-border-strong bg-surface px-2 text-[13px]"
              >
                <option>English</option><option>Hinglish</option><option>Hindi</option>
              </select>
              <Button
                size="sm"
                variant="secondary"
                className="flex-1"
                loading={pending}
                onClick={() =>
                  start(async () => {
                    const r = await aiPitchAction(leadId, lang);
                    if (!r.ok) return void toast.error(r.error);
                    setPitch(r.data);
                  })
                }
              >
                {!pending && <Sparkles className="h-3.5 w-3.5 text-accent" />} {aiOn ? "Write pitch with AI" : "Write pitch"}
              </Button>
            </div>
            {pitch && (
              <div className="animate-in rounded-xl border border-accent/30 bg-accent-soft p-3 text-[13px]">
                <p className="font-medium text-accent">Say this:</p>
                <p className="mt-0.5 text-fg">&ldquo;{pitch.pitch}&rdquo;</p>
                <p className="mt-2 text-fg-muted">{pitch.why}</p>
                {pitch.caution && <p className="mt-2 flex gap-1.5 text-warning"><TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />{pitch.caution}</p>}
              </div>
            )}
            <ul className="space-y-2">
              {top.map((m, i) => (
                <li key={m.id} className="rounded-xl border border-border p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-sm font-medium">
                        <CreditCard className="h-3.5 w-3.5 text-fg-subtle" />
                        <span className="truncate">{m.bank} {m.name}</span>
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {(pitch ? m.id === pitch.bestCardId : i === 0) && <Badge tone="success">Best fit</Badge>}
                        {m.ltf ? <Badge tone="info">Lifetime free</Badge> : <Badge>Fee {formatINR(m.annualFee)}</Badge>}
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="tnum text-sm font-semibold text-success">{formatINR(m.commission)}</p>
                      <p className="tnum text-[11px] text-fg-subtle">Fit {m.fit}%</p>
                    </div>
                  </div>
                  {m.reasons.length > 0 && <p className="mt-2 text-xs text-fg-muted">{m.reasons.join(" · ")}</p>}
                  <Button size="sm" variant="outline" className="mt-2.5 w-full" onClick={() => setSendFor(m.id)} disabled={send.dnc}>
                    <Send className="h-3.5 w-3.5" /> Send this link
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
        {blocked.length > 0 && (
          <div>
            <button type="button" onClick={() => setShowBlocked(!showBlocked)} className="flex cursor-pointer items-center gap-1 text-[13px] text-fg-muted hover:text-fg" aria-expanded={showBlocked}>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showBlocked ? "rotate-180" : ""}`} /> {blocked.length} {blocked.length === 1 ? "card" : "cards"} not eligible
            </button>
            {showBlocked && (
              <ul className="mt-2 space-y-1.5 text-xs">
                {blocked.map((m) => (
                  <li key={m.id} className="flex justify-between gap-2 rounded-lg bg-surface-2 px-2.5 py-1.5">
                    <span className="truncate font-medium text-fg-muted">{m.bank} {m.name}</span>
                    <span className="shrink-0 text-danger">{m.blockers[0]}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardBody>
      <SendLinkDialog {...send} open={!!sendFor} defaultProductId={sendFor ?? undefined} onClose={() => setSendFor(null)} />
    </Card>
  );
}
