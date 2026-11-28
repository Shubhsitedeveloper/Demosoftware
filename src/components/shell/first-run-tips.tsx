"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Lightbulb, X } from "lucide-react";

/**
 * Short "how this works" card for a new user. Shown until they close it; the choice is remembered on this
 * device only (browser storage can be missing or blocked, in which case the card simply shows again).
 */
export function FirstRunTips({ storageKey, title, steps }: { storageKey: string; title: string; steps: ReactNode[] }) {
  // Hidden until the browser says otherwise, so a returning user never sees it flash.
  const [show, setShow] = useState(false);
  useEffect(() => {
    let hidden = false;
    try {
      hidden = window.localStorage.getItem(storageKey) === "1";
    } catch {
      /* storage blocked: show the tips */
    }
    // Reading browser storage has to happen after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!hidden) setShow(true);
  }, [storageKey]);
  if (!show) return null;
  const close = () => {
    setShow(false);
    try {
      window.localStorage.setItem(storageKey, "1");
    } catch {
      /* storage blocked: it hides for this visit only */
    }
  };
  return (
    <section className="animate-in relative rounded-2xl border border-accent/30 bg-accent-soft/50 p-4 pr-12" aria-labelledby={`${storageKey}-title`}>
      <h2 id={`${storageKey}-title`} className="flex items-center gap-2 text-sm font-semibold">
        <Lightbulb className="h-4 w-4 text-accent" aria-hidden /> {title}
      </h2>
      <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-fg-muted marker:font-medium marker:text-fg">
        {steps.map((s, i) => <li key={i}>{s}</li>)}
      </ol>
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
