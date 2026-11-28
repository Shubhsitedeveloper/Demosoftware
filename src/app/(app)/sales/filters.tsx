"use client";

import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Search, X } from "lucide-react";
import { Input, Select } from "@/components/ui/input";
import { SALE_STATUSES, SALE_STATUS_LABEL } from "@/lib/constants";
import { monthLabel } from "@/lib/format";

export function SalesFilters({
  products,
  agents,
  months,
}: {
  products: { id: string; label: string }[];
  agents: { id: string; name: string }[] | null;
  months: string[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [pending, start] = useTransition();

  const set = (key: string, value: string) => {
    const p = new URLSearchParams(sp.toString());
    if (value) p.set(key, value);
    else p.delete(key);
    p.delete("page");
    start(() => router.replace(`${pathname}?${p.toString()}`, { scroll: false }));
  };

  useEffect(() => {
    const t = setTimeout(() => {
      if ((sp.get("q") ?? "") !== q) set("q", q.trim());
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const active = ["status", "product", "agent", "month", "q"].some((k) => sp.get(k));

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center" aria-busy={pending}>
      <div className="relative sm:w-64">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or GroMo reference" className="pl-9" aria-label="Search sales" />
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Select aria-label="Month" value={sp.get("month") ?? ""} onChange={(e) => set("month", e.target.value)} className="sm:w-40">
          <option value="">All months</option>
          {months.map((m) => (
            <option key={m} value={m}>{monthLabel(m)}</option>
          ))}
        </Select>
        <Select aria-label="Status" value={sp.get("status") ?? ""} onChange={(e) => set("status", e.target.value)} className="sm:w-36">
          <option value="">All statuses</option>
          {SALE_STATUSES.map((s) => (
            <option key={s} value={s}>{SALE_STATUS_LABEL[s]}</option>
          ))}
        </Select>
        <Select aria-label="Card" value={sp.get("product") ?? ""} onChange={(e) => set("product", e.target.value)} className="sm:w-48">
          <option value="">All cards</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </Select>
        {agents && (
          <Select aria-label="Agent" value={sp.get("agent") ?? ""} onChange={(e) => set("agent", e.target.value)} className="sm:w-40">
            <option value="">All agents</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </Select>
        )}
      </div>
      {active && (
        <button
          type="button"
          onClick={() => {
            setQ("");
            start(() => router.replace(pathname, { scroll: false }));
          }}
          className="inline-flex h-10 cursor-pointer items-center gap-1 rounded-xl px-3 text-sm text-fg-muted hover:bg-surface-2 hover:text-fg"
        >
          <X className="h-4 w-4" aria-hidden /> Clear filters
        </button>
      )}
    </div>
  );
}
