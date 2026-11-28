"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Lightbulb, X } from "lucide-react";
import { tipsView, TIPS_SEEN, TIPS_CLOSED, type TipsMode, type TipsView } from "./first-run-tips-state";

/**
 * Short "how this works" card for a new user. The choice is remembered on this device only (browser storage can be
 * missing or blocked, in which case the card simply shows open again).
 *
 * mode "dismiss" (default): shown until closed, then gone.
 * mode "collapse": open on the first view only; after that it is a one-line "title" row the user can open again,
 * so reference help (like how the money works) stays one tap away without pushing the day's numbers down.
 */
export function FirstRunTips({ storageKey, title, steps, mode = "dismiss" }: { storageKey: string; title: string; steps: ReactNode[]; mode?: TipsMode }) {
  // Before hydration: nothing for "dismiss" (a returning user never sees it flash), the one-line row for "collapse".
  const [view, setView] = useState<TipsView>(mode === "collapse" ? "collapsed" : "hidden");
  // Read storage once per key: the first view marks the card as seen, so a second run of this effect (React runs
  // effects twice in development) must not read that mark back and collapse the card straight away.
  const readFor = useRef<string | null>(null);
  useEffect(() => {
    if (readFor.current === storageKey) return;
    readFor.current = storageKey;
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(storageKey);
    } catch {
      /* storage blocked: treat as a first view */
    }
    const next = tipsView(stored, mode);
    // Reading browser storage has to happen after hydration.
    setView(next);
    if (mode === "collapse" && next === "open") {
      try {
        window.localStorage.setItem(storageKey, TIPS_SEEN);
      } catch {
        /* storage blocked: it opens again next time */
      }
    }
  }, [storageKey, mode]);
  if (view === "hidden") return null;
  const headingId = `${storageKey}-title`;
  const list = (
    <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-fg-muted marker:font-medium marker:text-fg">
      {steps.map((s, i) => <li key={i}>{s}</li>)}
    </ol>
  );

  if (mode === "collapse") {
    const open = view === "open";
    return (
      <section className="rounded-2xl border border-accent/30 bg-accent-soft/50" aria-labelledby={headingId}>
        <h2 id={headingId} className="text-sm font-semibold">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setView(open ? "collapsed" : "open")}
            className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-2xl px-4 py-2 text-left"
          >
            <Lightbulb className="h-4 w-4 shrink-0 text-accent" aria-hidden />
            <span className="flex-1">{title}</span>
            <ChevronDown className={`h-4 w-4 shrink-0 text-fg-muted transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
          </button>
        </h2>
        {open && <div className="-mt-1 px-4 pb-4">{list}</div>}
      </section>
    );
  }

  const close = () => {
    setView("hidden");
    try {
      window.localStorage.setItem(storageKey, TIPS_CLOSED);
    } catch {
      /* storage blocked: it hides for this visit only */
    }
  };
  return (
    <section className="animate-in relative rounded-2xl border border-accent/30 bg-accent-soft/50 p-4 pr-12" aria-labelledby={headingId}>
      <h2 id={headingId} className="flex items-center gap-2 text-sm font-semibold">
        <Lightbulb className="h-4 w-4 text-accent" aria-hidden /> {title}
      </h2>
      {list}
      <button
        type="button"
        onClick={close}
        className="absolute top-1 right-1 grid h-11 w-11 cursor-pointer place-items-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg"
        aria-label="Got it, hide these tips"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </section>
  );
}
