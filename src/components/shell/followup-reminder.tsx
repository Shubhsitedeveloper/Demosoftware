"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AlarmClock, BellRing, X } from "lucide-react";
import { plural } from "@/lib/format";

type Due = { due: number; latest: { id: string; name: string; at: string } | null; nextAt: string | null };

const POLL_MS = 5 * 60_000;
const DISMISS_KEY = "followups-dismissed";

function canNotify() {
  return typeof window !== "undefined" && "Notification" in window;
}

/**
 * Makes sure a due follow-up actually reaches the agent while the app is open:
 *  - a banner on every screen while follow-ups are overdue,
 *  - a toast the moment a new one falls due,
 *  - an optional browser notification (asked for only when the user taps the button).
 * The count shown in the menu is returned to the shell through `onCount`.
 */
export function FollowupReminder({ initialDue, onCount }: { initialDue: number; onCount: (n: number) => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const [due, setDue] = useState(initialDue);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">("default");
  const known = useRef(initialDue);
  const lastId = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A fresh server count (navigation) replaces the polled one.
  const [seenInitial, setSeenInitial] = useState(initialDue);
  if (initialDue !== seenInitial) { setSeenInitial(initialDue); setDue(initialDue); }
  useEffect(() => { known.current = initialDue; }, [initialDue]);
  useEffect(() => { onCount(due); }, [due, onCount]);

  useEffect(() => {
    // Browser-only state, read after hydration so the server and first client render match.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPerm(canNotify() ? Notification.permission : "unsupported");
    try {
      const v = sessionStorage.getItem(DISMISS_KEY);
      if (v) setDismissedAt(Number(v));
    } catch {}
  }, []);

  const announce = useCallback((d: Due) => {
    const who = d.latest?.name ?? "a customer";
    const href = d.latest ? `/leads/${d.latest.id}` : "/followups";
    toast("Follow-up due now", {
      description: d.due > 1 ? `${who} and ${plural(d.due - 1, "other")}` : `Call ${who}`,
      icon: <AlarmClock className="h-4 w-4" aria-hidden />,
      duration: 12_000,
      action: { label: "Open", onClick: () => router.push(href) },
    });
    if (canNotify() && Notification.permission === "granted" && document.visibilityState !== "visible") {
      try {
        const n = new Notification("Follow-up due now", { body: `Call ${who}${d.due > 1 ? ` (+${d.due - 1} more)` : ""}`, tag: "followup-due" });
        n.onclick = () => { window.focus(); router.push(href); n.close(); };
      } catch {}
    }
  }, [router]);

  const check = useCallback(async () => {
    try {
      const res = await fetch("/api/followups/due", { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) return null;
      const d = (await res.json()) as Due;
      const isNew = d.due > known.current || (d.due > 0 && d.latest && lastId.current && d.latest.id !== lastId.current && Date.now() - new Date(d.latest.at).getTime() < 2 * POLL_MS);
      if (isNew) {
        announce(d);
        setDismissedAt(null);
        try { sessionStorage.removeItem(DISMISS_KEY); } catch {}
      }
      known.current = d.due;
      lastId.current = d.latest?.id ?? null;
      setDue(d.due);
      return d;
    } catch {
      return null;
    }
  }, [announce]);

  // Poll once a minute while the tab is visible, and exactly when the next follow-up falls due.
  useEffect(() => {
    let stopped = false;
    const schedule = (d: Due | null) => {
      if (stopped) return;
      let wait = POLL_MS;
      if (d?.nextAt) wait = Math.min(POLL_MS, Math.max(1500, new Date(d.nextAt).getTime() - Date.now() + 1000));
      timer.current = setTimeout(run, wait);
    };
    const run = async () => {
      if (document.visibilityState === "hidden" && !(canNotify() && Notification.permission === "granted")) return schedule(null);
      schedule(await check());
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (timer.current) clearTimeout(timer.current);
      run();
    };
    timer.current = setTimeout(run, 4000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      if (timer.current) clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [check]);

  const enable = async () => {
    if (!canNotify()) return;
    const p = await Notification.requestPermission();
    setPerm(p);
    if (p === "granted") toast.success("Reminders are on. You will be alerted while this app is open.");
    else if (p === "denied") toast.message("Notifications are blocked in your browser settings. Reminders will still show inside the app.");
  };

  // The follow-ups and calling screens already show this work.
  const hideHere = pathname.startsWith("/followups") || pathname.startsWith("/calling");
  const dismissed = dismissedAt !== null && dismissedAt >= due;
  if (due <= 0 || hideHere || dismissed) return null;

  return (
    <div className="animate-in mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-warning/30 bg-warning-soft px-3 py-2 sm:px-4 sm:py-3" role="status">
      <AlarmClock className="h-5 w-5 shrink-0 text-warning" aria-hidden />
      <p className="min-w-0 flex-1 basis-24 text-sm font-medium text-fg">
        {plural(due, "follow-up")} due now
        <span className="hidden text-[13px] font-normal text-fg-muted sm:block">Customers who asked for a call back convert best when called on time.</span>
      </p>
      <div className="ml-auto flex items-center gap-1.5">
        {perm === "default" && (
          <button type="button" onClick={enable} className="hidden h-11 sm:inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-fg-muted hover:bg-surface hover:text-fg md:h-10">
            <BellRing className="h-4 w-4" aria-hidden /> Turn on alerts
          </button>
        )}
        <Link href="/followups" className="inline-flex h-11 items-center rounded-xl bg-primary px-4 text-sm font-medium text-on-primary hover:bg-primary-hover md:h-10">
          Call now
        </Link>
        <button
          type="button"
          aria-label="Hide reminder"
          onClick={() => {
            setDismissedAt(due);
            try { sessionStorage.setItem(DISMISS_KEY, String(due)); } catch {}
          }}
          className="grid h-11 w-11 cursor-pointer place-items-center rounded-xl text-fg-muted hover:bg-surface hover:text-fg md:h-10 md:w-10"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}
