"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { CalendarClock, Check, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, Textarea } from "@/components/ui/input";
import { cn } from "@/components/ui/cn";
import {
  CALL_OUTCOMES, CALL_OUTCOME_LABEL, EMPLOYMENT_LABEL, LEAD_STATUSES, LEAD_STATUS_LABEL,
  type CallOutcome, type Employment, type LeadStatus,
} from "@/lib/constants";
import { formatDate, formatINR } from "@/lib/format";
import { aiCleanNoteAction, type LogCallInput, type NoteSuggestion } from "./actions";
import { Chip } from "./chips";
import { followUpPresets, parseIstLocal, toIstLocal } from "./ist";

const OUTCOME_TONE: Record<CallOutcome, "success" | "danger" | "warning" | "primary"> = {
  CONNECTED: "success",
  NO_ANSWER: "warning",
  BUSY: "warning",
  SWITCHED_OFF: "warning",
  CALLBACK: "primary",
  WRONG_NUMBER: "danger",
};

export function LogCallForm({
  leadId,
  status,
  submitLabel = "Save call",
  onSubmit,
  shortcuts = false,
  secondary,
  aiOn,
}: {
  leadId: string;
  status: string;
  submitLabel?: string;
  onSubmit: (input: LogCallInput) => Promise<boolean>;
  shortcuts?: boolean;
  secondary?: React.ReactNode;
  aiOn: boolean;
}) {
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [note, setNote] = useState("");
  const [newStatus, setNewStatus] = useState<string>(status);
  const [followUp, setFollowUp] = useState<Date | null>(null);
  const [custom, setCustom] = useState(false);
  const [suggestion, setSuggestion] = useState<NoteSuggestion | null>(null);
  const [profile, setProfile] = useState<LogCallInput["profile"]>(undefined);
  const [aiPending, startAi] = useTransition();
  const [saving, setSaving] = useState(false);
  const presets = useMemo(() => followUpPresets(), []);

  // Reset when the lead changes (calling mode)
  useEffect(() => {
    setOutcome(null); setNote(""); setNewStatus(status); setFollowUp(null); setCustom(false); setSuggestion(null); setProfile(undefined);
  }, [leadId, status]);

  useEffect(() => {
    if (!shortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable]")) return;
      const n = Number(e.key);
      if (n >= 1 && n <= CALL_OUTCOMES.length) { setOutcome(CALL_OUTCOMES[n - 1]); e.preventDefault(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcuts]);

  function cleanNote() {
    startAi(async () => {
      const r = await aiCleanNoteAction(note);
      if (!r.ok) { toast.error(r.error); return; }
      setSuggestion(r.data);
    });
  }

  function acceptSuggestion() {
    if (!suggestion) return;
    setNote(suggestion.summary);
    if (suggestion.suggestedStatus) setNewStatus(suggestion.suggestedStatus);
    if (suggestion.followUpAt) setFollowUp(new Date(suggestion.followUpAt));
    const ex = suggestion.extracted;
    const p: NonNullable<LogCallInput["profile"]> = {};
    if (ex.monthlyIncome) p.monthlyIncome = Math.round(ex.monthlyIncome);
    if (ex.cibil && ex.cibil >= 300 && ex.cibil <= 900) p.cibil = Math.round(ex.cibil);
    if (ex.city) p.city = ex.city;
    if (ex.employment && ex.employment in EMPLOYMENT_LABEL) p.employment = ex.employment as Employment;
    if (Object.keys(p).length) setProfile(p);
    setSuggestion(null);
    toast.success("Suggestion applied");
  }

  async function submit() {
    setSaving(true);
    try {
      const ok = await onSubmit({
        leadId,
        outcome,
        note,
        status: newStatus !== status ? (newStatus as LeadStatus) : null,
        followUpAt: followUp ? followUp.toISOString() : undefined,
        profile,
      });
      if (ok) {
        setOutcome(null); setNote(""); setFollowUp(null); setCustom(false); setProfile(undefined);
      }
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!shortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); void submit(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="space-y-4">
      <div>
        <p className="mb-2 text-[13px] font-medium text-fg">Call result</p>
        <div className="flex flex-wrap gap-2">
          {CALL_OUTCOMES.map((o, i) => (
            <Chip key={o} active={outcome === o} tone={OUTCOME_TONE[o]} onClick={() => setOutcome(outcome === o ? null : o)} shortcut={shortcuts ? String(i + 1) : undefined}>
              {CALL_OUTCOME_LABEL[o]}
            </Chip>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <label htmlFor={`note-${leadId}`} className="text-[13px] font-medium">Note</label>
          <Button type="button" size="sm" variant="ghost" onClick={cleanNote} loading={aiPending} disabled={note.trim().length < 3} className="text-accent hover:bg-accent-soft hover:text-accent">
            {!aiPending && <Sparkles className="h-3.5 w-3.5" />} {aiOn ? "Clean up with AI" : "Smart fill"}
          </Button>
        </div>
        <Textarea
          id={`note-${leadId}`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Salary 40K, call back tomorrow 4 PM, interested in the Amazon card"
          maxLength={2000}
          rows={3}
        />
        {suggestion && (
          <div className="animate-in mt-2 rounded-xl border border-accent/30 bg-accent-soft p-3 text-[13px]">
            <p className="mb-1 flex items-center gap-1.5 font-medium text-accent"><Sparkles className="h-3.5 w-3.5" /> {suggestion.ai ? "AI suggestion" : "Smart suggestion"}</p>
            <p className="text-fg">{suggestion.summary}</p>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-fg-muted">
              <li>Interest: <b className="text-fg">{suggestion.interest}</b></li>
              {suggestion.suggestedStatus && <li>Status: <b className="text-fg">{LEAD_STATUS_LABEL[suggestion.suggestedStatus]}</b></li>}
              {suggestion.followUpAt && <li>Follow-up: <b className="text-fg">{formatDate(suggestion.followUpAt, true)}</b></li>}
              {suggestion.extracted.monthlyIncome && <li>Income: <b className="text-fg">{formatINR(suggestion.extracted.monthlyIncome)}</b></li>}
              {suggestion.extracted.cibil && <li>CIBIL: <b className="text-fg">{suggestion.extracted.cibil}</b></li>}
              {suggestion.extracted.city && <li>City: <b className="text-fg">{suggestion.extracted.city}</b></li>}
            </ul>
            <div className="mt-3 flex gap-2">
              <Button type="button" size="sm" onClick={acceptSuggestion}><Check className="h-3.5 w-3.5" /> Apply</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setSuggestion(null)}>Dismiss</Button>
            </div>
          </div>
        )}
        {profile && (
          <p className="mt-2 text-xs text-fg-muted">Profile will also be updated: {Object.entries(profile).map(([k, v]) => `${k}: ${v}`).join(", ")}</p>
        )}
      </div>

      <div>
        <p className="mb-2 flex items-center gap-1.5 text-[13px] font-medium"><CalendarClock className="h-3.5 w-3.5 text-fg-muted" /> Follow-up</p>
        <div className="flex flex-wrap gap-2">
          {presets.map((p) => (
            <Chip key={p.label} active={!custom && followUp?.getTime() === p.at.getTime()} onClick={() => { setCustom(false); setFollowUp(followUp?.getTime() === p.at.getTime() ? null : p.at); }}>
              {p.label}
            </Chip>
          ))}
          <Chip active={custom} onClick={() => { setCustom(!custom); if (custom) setFollowUp(null); }}>Custom</Chip>
        </div>
        {custom && (
          <input
            type="datetime-local"
            aria-label="Follow-up date and time (IST)"
            className="mt-2 h-10 w-full rounded-xl border border-border-strong bg-surface px-3 text-fg focus:border-primary focus:outline-none sm:w-auto"
            min={toIstLocal(new Date())}
            value={followUp ? toIstLocal(followUp) : ""}
            onChange={(e) => setFollowUp(parseIstLocal(e.target.value))}
          />
        )}
        {followUp && (
          <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-primary-soft px-2 py-1 text-xs text-primary">
            {formatDate(followUp, true)}
            <button type="button" onClick={() => { setFollowUp(null); setCustom(false); }} aria-label="Remove follow-up" className="-m-2 grid h-8 w-8 cursor-pointer place-items-center"><X className="h-3 w-3" /></button>
          </p>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <div>
          <label htmlFor={`status-${leadId}`} className="mb-1.5 block text-[13px] font-medium">Status</label>
          <Select id={`status-${leadId}`} value={newStatus} onChange={(e) => setNewStatus(e.target.value)}>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>{LEAD_STATUS_LABEL[s]}</option>
            ))}
          </Select>
        </div>
        <div className={cn("flex gap-2", secondary ? "justify-between" : "justify-end")}>
          {secondary}
          <Button type="button" onClick={submit} loading={saving} className="min-w-32">
            {submitLabel}
            {shortcuts && <kbd className="hidden rounded border border-current/30 px-1 font-mono text-[10px] opacity-70 lg:inline">⌘↵</kbd>}
          </Button>
        </div>
      </div>
    </div>
  );
}
