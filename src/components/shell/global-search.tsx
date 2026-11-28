"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Search } from "lucide-react";
import { cn } from "@/components/ui/cn";

/**
 * Lead search available on every screen. Finds by name, city, last 4 digits
 * or a full 10-digit mobile number (matched securely on the server).
 * Press "/" to jump to it on a keyboard.
 */
export function GlobalSearch({ className, id: idProp, shortcut = false, autoFocus = false, onDone }: {
  className?: string;
  id?: string;
  shortcut?: boolean;
  autoFocus?: boolean;
  onDone?: () => void;
}) {
  const router = useRouter();
  const autoId = useId();
  const id = idProp ?? autoId;
  const ref = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: string; name: string; phone: string; city: string | null; status: string; reference?: string | null }[] | null>(null);
  const shown = q.trim().length >= 2 ? results : null;
  const close = () => { setQ(""); setResults(null); ref.current?.blur(); onDone?.(); };

  // Results while typing (after a short pause), limited to leads this user may see.
  useEffect(() => {
    const v = q.trim();
    if (v.length < 2) return; // nothing is shown below two characters (see `shown`)
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/leads/search?q=${encodeURIComponent(v)}`, { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : { results: [] }))
        .then((d) => setResults(d.results ?? []))
        .catch(() => {});
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q]);

  useEffect(() => {
    if (!shortcut) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        if (ref.current?.offsetParent) ref.current.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut]);

  return (
    <form
      role="search"
      action="/leads"
      className={cn("relative", className)}
      onSubmit={(e) => {
        e.preventDefault();
        const v = q.trim();
        if (!v) return;
        router.push(`/leads?q=${encodeURIComponent(v)}`);
        close();
      }}
    >
      <label htmlFor={id} className="sr-only">Search leads by name, city, mobile number or GroMo reference</label>
      <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
      <input
        ref={ref}
        id={id}
        name="q"
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        autoFocus={autoFocus}
        maxLength={60}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") close(); }}
        aria-controls={`${id}-results`}
        placeholder="Search leads or number"
        className="h-11 w-full rounded-xl border border-border bg-surface-2 pr-9 pl-9 text-base text-fg placeholder:text-fg-subtle focus:border-primary focus:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 lg:h-9 lg:rounded-lg lg:text-sm [&::-webkit-search-cancel-button]:appearance-none"
      />
      {shortcut && !q && (
        <kbd className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded border border-border bg-surface px-1.5 text-[11px] text-fg-subtle lg:block" aria-hidden>/</kbd>
      )}
      {shown && (
        <div id={`${id}-results`} className="absolute top-full right-0 left-0 z-40 mt-1.5 overflow-hidden rounded-xl border border-border bg-surface shadow-pop" aria-live="polite">
          {shown.length === 0 ? (
            <p className="px-3 py-3 text-sm text-fg-muted">No leads match. Press Enter to search everything.</p>
          ) : (
            <ul>
              {shown.map((r) => (
                <li key={r.id}>
                  <Link href={`/leads/${r.id}`} prefetch={false} onClick={close} className="flex min-h-11 items-center justify-between gap-3 px-3 py-2 hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-fg">{r.name}</span>
                      <span className="tnum block truncate text-xs text-fg-muted">{r.phone}{r.city ? ` · ${r.city}` : ""}</span>
                      {r.reference && <span className="block text-xs break-all text-fg-muted">Ref <span className="font-mono">{r.reference}</span></span>}
                    </span>
                    <span className="shrink-0 text-xs text-fg-muted">{r.status}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}
