"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { CalendarClock, Check, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, Textarea } from "@/components/ui/input";
import { cn } from "@/components/ui/cn";
import {
  CALL_OUTCOMES, CALL_OUTCOME_LABEL, EMPLOYMENT_LABEL, LEAD_STATUS_LABEL, MANUAL_LEAD_STATUSES, isManualLeadStatus,
  type CallOutcome, type Employment, type LeadStatus,
} from "@/lib/constants";
import { formatDate, formatINR } from "@/lib/format";
import { aiCleanNoteAction, type LogCallInput, type NoteSuggestion } from "./actions";
import { Chip } from "./chips";
import { followUpPresets, parseIstLocal, toIstLocal } from "./ist";
import { saveBlocker } from "./log-call-rules";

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
  requireOutcome = false,
}: {
  leadId: string;
  status: string;
  submitLabel?: string;
  onSubmit: (input: LogCallInput) => Promise<boolean>;
  shortcuts?: boolean;
  secondary?: React.ReactNode;
  aiOn: boolean;
  /** Calling mode: a call result must be chosen before saving (and moving on). */
  requireOutcome?: boolean;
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
  const busy = useRef(false); // blocks a second save before React re-renders (double tap, Ctrl+Enter twice)
  const suggestionRef = useRef<HTMLDivElement>(null);
  const saveBarRef = useRef<HTMLDivElement>(null);
  // The save bar is sticky on phones. Publish its height so the page's scroll-padding (globals.css) keeps a
  // focused chip or field above it instead of underneath it (WCAG 2.4.11).
  useEffect(() => {
    const bar = saveBarRef.current;
    if (!bar || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const ro = new ResizeObserver(() => root.style.setProperty("--save-bar-h", `${Math.ceil(bar.getBoundingClientRect().height)}px`));
    ro.observe(bar);
    return () => { ro.disconnect(); root.style.removeProperty("--save-bar-h"); };
  }, []);
  const presets = useMemo(() => followUpPresets(), []);
  // Link Sent / Applied / Approved / Rejected follow the application, so they cannot be picked here.
  const derived = !isManualLeadStatus(status);
  const statusOptions = derived ? (status === "LINK_SENT" ? (["NOT_INTERESTED"] as LeadStatus[]) : []) : MANUAL_LEAD_STATUSES;

  function pickOutcome(o: CallOutcome | null) {
    setOutcome(o);
    // "Call back later" always needs a time: pre-select the next sensible slot, the agent can change it.
    if (o === "CALLBACK" && !followUp && presets.length) {
      setCustom(false);
      setFollowUp((presets.find((p) => p.at.getTime() - Date.now() > 90 * 60000) ?? presets[0]).at);
    }
  }

  // Reset when the lead changes (calling mode). Adjusted during render so the old lead's answers never paint.
  const formKey = `${leadId}|${status}`;
  const [seenKey, setSeenKey] = useState(formKey);
  if (formKey !== seenKey) {
    setSeenKey(formKey);
    setOutcome(null); setNote(""); setNewStatus(status); setFollowUp(null); setCustom(false); setSuggestion(null); setProfile(undefined);
  }

  useEffect(() => {
    if (!shortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable]")) return;
      const n = Number(e.key);
      if (n >= 1 && n <= CALL_OUTCOMES.length) { pickOutcome(CALL_OUTCOMES[n - 1]); e.preventDefault(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shortcuts, followUp, presets]);

  function cleanNote() {
    startAi(async () => {
      const r = await aiCleanNoteAction(note, leadId);
      if (!r.ok) { toast.error(r.error); return; }
      setSuggestion(r.data);
      requestAnimationFrame(() => suggestionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
    });
  }

  function acceptSuggestion() {
    if (!suggestion) return;
    setNote(suggestion.summary);
    if (suggestion.suggestedStatus && statusOptions.includes(suggestion.suggestedStatus)) setNewStatus(suggestion.suggestedStatus);
    if (suggestion.followUpAt && new Date(suggestion.followUpAt).getTime() > Date.now()) { setCustom(false); setFollowUp(new Date(suggestion.followUpAt)); }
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

  const blocker = saveBlocker({ outcome, requireOutcome, hasFollowUp: !!followUp });
  const hintId = `save-hint-${leadId}`;

  async function submit() {
    if (busy.current) return;
    if (blocker) { toast.error(blocker); return; }
    if (!outcome && !note.trim() && newStatus === status && !followUp) { toast.error("Select a call result or add a note"); return; }
    if (followUp && followUp.getTime() < Date.now() - 60_000) { toast.error("Follow-up time is in the past. Pick a later time."); return; }
    busy.current = true;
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
      busy.current = false;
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
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap" role="group" aria-label="Call result">
          {CALL_OUTCOMES.map((o, i) => (
            <Chip key={o} active={outcome === o} tone={OUTCOME_TONE[o]} onClick={() => pickOutcome(outcome === o ? null : o)} shortcut={shortcuts ? String(i + 1) : undefined}>
              {CALL_OUTCOME_LABEL[o]}
            </Chip>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <label htmlFor={`note-${leadId}`} className="text-[13px] font-medium">Note</label>
          <Button type="button" size="sm" variant="ghost" onClick={cleanNote} loading={aiPending} disabled={note.trim().length < 3} className="text-accent hover:bg-accent-soft hover:text-accent">
            {!aiPending && <Sparkles className="h-3.5 w-3.5" />} {aiOn ? "Clean up with AI" : "Fill from note"}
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
          <div ref={suggestionRef} className="animate-in mt-2 scroll-mb-28 rounded-xl border border-accent/30 bg-accent-soft p-3 text-[13px]">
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
          <p className="mt-2 text-xs text-fg-muted">
            Profile will also be updated: {[
              profile.monthlyIncome != null && `Income ${formatINR(profile.monthlyIncome)}`,
              profile.cibil != null && `CIBIL ${profile.cibil}`,
              profile.city && `City ${profile.city}`,
              profile.employment && `Employment ${EMPLOYMENT_LABEL[profile.employment]}`,
            ].filter(Boolean).join(", ")}
          </p>
        )}
      </div>

      <div>
        <p className="mb-2 flex items-center gap-1.5 text-[13px] font-medium">
          <CalendarClock className="h-3.5 w-3.5 text-fg-muted" aria-hidden /> Follow-up
          {outcome === "CALLBACK" && <span className="font-normal text-fg-muted">(needed for a call back)</span>}
        </p>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap" role="group" aria-label="Follow-up time">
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
            className="mt-2 h-11 w-full rounded-xl md:h-10 border border-border-strong bg-surface px-3 text-fg focus:border-primary focus:outline-none sm:w-auto"
            min={toIstLocal(new Date())}
            value={followUp ? toIstLocal(followUp) : ""}
            onChange={(e) => setFollowUp(parseIstLocal(e.target.value))}
          />
        )}
        {followUp && (
          <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-primary-soft px-2 py-1 text-xs text-primary">
            {formatDate(followUp, true)}
            <button type="button" onClick={() => { setFollowUp(null); setCustom(false); }} aria-label="Remove follow-up" className="-my-3 -mr-3 grid h-11 w-11 cursor-pointer place-items-center"><X className="h-3 w-3" /></button>
          </p>
        )}
      </div>

      <div>
        <label htmlFor={`status-${leadId}`} className="mb-1.5 block text-[13px] font-medium">Lead status</label>
        {derived && statusOptions.length === 0 ? (
          <p id={`status-${leadId}`} className="rounded-xl bg-surface-2 px-3 py-2.5 text-[13px] text-fg-muted">
            <b className="font-medium text-fg">{LEAD_STATUS_LABEL[status as LeadStatus] ?? status}</b> · follows the customer&apos;s application
          </p>
        ) : (
          <Select id={`status-${leadId}`} value={newStatus} onChange={(e) => setNewStatus(e.target.value)}>
            {derived && <option value={status}>{LEAD_STATUS_LABEL[status as LeadStatus] ?? status} (set automatically)</option>}
            {statusOptions.map((s) => (
              <option key={s} value={s}>{LEAD_STATUS_LABEL[s]}</option>
            ))}
          </Select>
        )}
      </div>

      {/* On phones the save bar stays in reach above the bottom navigation. */}
      <div ref={saveBarRef} className={cn(
        "sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-20 -mx-2 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface p-2 shadow-pop",
        "lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none lg:backdrop-blur-none",
        secondary ? "justify-between" : "justify-end",
      )}>
        {blocker && (
          <p id={hintId} className="basis-full px-1 text-[13px] text-fg-muted lg:basis-auto lg:text-right" aria-live="polite">{blocker}</p>
        )}
        {secondary}
        <Button type="button" onClick={submit} loading={saving} disabled={!!blocker} aria-describedby={blocker ? hintId : undefined} className="min-w-32 flex-1 lg:flex-none">
          {submitLabel}
          {shortcuts && <kbd className="hidden rounded border border-current/30 px-1 font-mono text-[10px] opacity-70 lg:inline">⌘↵</kbd>}
        </Button>
      </div>
    </div>
  );
}
