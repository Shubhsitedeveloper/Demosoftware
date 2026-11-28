"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Search, X } from "lucide-react";
import { Input, Select } from "@/components/ui/input";
import { LEAD_SOURCES, LEAD_STATUSES, LEAD_STATUS_LABEL } from "@/lib/constants";

export function LeadFilters({ agents, showAgent }: { agents: { id: string; name: string }[]; showAgent: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [pending, start] = useTransition();

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(sp.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    start(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }));
  };

  useEffect(() => {
    const t = setTimeout(() => {
      if ((sp.get("q") ?? "") !== q) set("q", q.trim());
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const active = ["status", "score", "agent", "source"].some((k) => sp.get(k));

  return (
    <div className="mb-4 space-y-3" aria-busy={pending}>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by name, last 4 digits or city"
          className="h-11 pl-9"
          aria-label="Search leads"
        />
        {pending && <span className="absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 animate-spin rounded-full border-2 border-primary border-r-transparent" aria-hidden />}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Select aria-label="Status" value={sp.get("status") ?? ""} onChange={(e) => set("status", e.target.value)} className="sm:w-40">
          <option value="">All statuses</option>
          {LEAD_STATUSES.map((s) => <option key={s} value={s}>{LEAD_STATUS_LABEL[s]}</option>)}
        </Select>
        <Select aria-label="Score" value={sp.get("score") ?? ""} onChange={(e) => set("score", e.target.value)} className="sm:w-36">
          <option value="">All scores</option>
          <option value="HOT">Hot</option>
          <option value="WARM">Warm</option>
          <option value="COLD">Cold</option>
        </Select>
        {showAgent && (
          <Select aria-label="Agent" value={sp.get("agent") ?? ""} onChange={(e) => set("agent", e.target.value)} className="sm:w-44">
            <option value="">All agents</option>
            <option value="none">Unassigned</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        )}
        <Select aria-label="Source" value={sp.get("source") ?? ""} onChange={(e) => set("source", e.target.value)} className="sm:w-36">
          <option value="">All sources</option>
          {LEAD_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
        <Select aria-label="Sort" value={sp.get("sort") ?? "score"} onChange={(e) => set("sort", e.target.value === "score" ? "" : e.target.value)} className="sm:w-44">
          <option value="score">Sort: Highest score</option>
          <option value="newest">Sort: Newest first</option>
          <option value="followup">Sort: Follow-up due</option>
        </Select>
        {active && (
          <button
            type="button"
            onClick={() => {
              const next = new URLSearchParams();
              if (sp.get("q")) next.set("q", sp.get("q")!);
              start(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }));
            }}
            className="inline-flex h-10 cursor-pointer items-center gap-1 rounded-xl px-3 text-sm text-fg-muted hover:bg-surface-2 hover:text-fg"
          >
            <X className="h-4 w-4" aria-hidden /> Clear filters
          </button>
        )}
      </div>
    </div>
  );
}
