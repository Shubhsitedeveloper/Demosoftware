"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronRight, Clock, MapPin } from "lucide-react";
import { Badge, ScoreBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Table } from "@/components/ui/misc";
import { cn } from "@/components/ui/cn";
import { LEAD_STATUS_LABEL, LEAD_STATUS_TONE, MANUAL_LEAD_STATUSES, type LeadStatus } from "@/lib/constants";
import { formatINR, plural, relativeTime } from "@/lib/format";
import { bulkAssign, bulkStatus, type BulkFilter } from "./actions";

export type LeadRow = {
  id: string;
  name: string;
  phone: string;
  city: string | null;
  income: number | null;
  status: string;
  score: number | null;
  scoreLabel: string | null;
  agent: string | null;
  followUp: string | null;
  overdue: boolean;
};

function StatusBadge({ status }: { status: string }) {
  const s = status as LeadStatus;
  return <Badge tone={LEAD_STATUS_TONE[s] ?? "neutral"}>{LEAD_STATUS_LABEL[s] ?? status}</Badge>;
}

export function LeadTable({ rows, canBulk, agents, total, filter, showAgent = true }: {
  rows: LeadRow[];
  canBulk: boolean;
  agents: { id: string; name: string }[];
  /** All leads matching the current filter (across pages). */
  total: number;
  filter: BulkFilter;
  showAgent?: boolean;
}) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  const all = rows.length > 0 && rows.every((r) => sel.has(r.id));

  const clear = () => { setSel(new Set()); setAllMatching(false); };
  const toggle = (id: string) => {
    setAllMatching(false);
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  const doBulk = (kind: "assign" | "status", value: string) => {
    if (!value) return;
    start(async () => {
      const ids = [...sel];
      const scope = allMatching ? filter : undefined;
      const res = kind === "assign" ? await bulkAssign(ids, value, scope) : await bulkStatus(ids, value, scope);
      if (res.ok) {
        toast.success(kind === "assign" ? `${plural(res.data, "lead")} assigned` : `Status updated on ${plural(res.data, "lead")}`);
        clear();
        router.refresh();
      } else toast.error(res.error);
    });
  };

  return (
    <>
      {canBulk && sel.size > 0 && (
        <div className="animate-in sticky top-14 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-primary/30 bg-primary-soft p-3 lg:top-2">
          <span className="tnum text-sm font-medium text-primary" aria-live="polite">
            {allMatching ? `All ${plural(total, "lead")} matching this filter selected` : `${sel.size} selected`}
          </span>
          {all && !allMatching && total > rows.length && (
            <button type="button" onClick={() => setAllMatching(true)} disabled={pending} className="inline-flex min-h-10 cursor-pointer items-center rounded-lg px-2 text-sm font-medium text-primary underline underline-offset-2 hover:no-underline">
              Select all {plural(total, "lead")} matching this filter
            </button>
          )}
          <Select aria-label="Assign to agent" defaultValue="" disabled={pending} onChange={(e) => { doBulk("assign", e.target.value); e.target.value = ""; }} className="h-10 w-auto min-w-40 bg-surface">
            <option value="" disabled>Assign to…</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
          <Select aria-label="Change status" defaultValue="" disabled={pending} onChange={(e) => { doBulk("status", e.target.value); e.target.value = ""; }} className="h-10 w-auto min-w-36 bg-surface">
            <option value="" disabled>Change status…</option>
            {MANUAL_LEAD_STATUSES.map((s) => <option key={s} value={s}>{LEAD_STATUS_LABEL[s]}</option>)}
          </Select>
          <Button variant="ghost" size="sm" onClick={clear} disabled={pending}>Clear</Button>
          {pending && <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-r-transparent" aria-hidden />}
        </div>
      )}

      {/* Desktop */}
      <div className="hidden overflow-hidden rounded-2xl border border-border bg-surface shadow-card md:block">
        <Table>
          <thead>
            <tr>
              {canBulk && (
                <th scope="col" className="w-10">
                  <input
                    type="checkbox"
                    aria-label="Select all leads on this page"
                    checked={all}
                    onChange={() => { setAllMatching(false); setSel(all ? new Set() : new Set(rows.map((r) => r.id))); }}
                    className="h-4 w-4 cursor-pointer accent-[var(--primary)]"
                  />
                </th>
              )}
              <th scope="col">Customer</th>
              <th scope="col">Score</th>
              <th scope="col">Status</th>
              <th scope="col">City</th>
              <th scope="col" className="text-right">Income</th>
              {showAgent && <th scope="col">Agent</th>}
              <th scope="col">Follow-up</th>
              <th scope="col" className="w-8"><span className="sr-only">Open</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={cn("cursor-pointer", sel.has(r.id) && "bg-primary-soft/50")} onClick={() => router.push(`/leads/${r.id}`)}>
                {canBulk && (
                  <td onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label={`Select ${r.name}`} checked={sel.has(r.id)} onChange={() => toggle(r.id)} className="h-4 w-4 cursor-pointer accent-[var(--primary)]" />
                  </td>
                )}
                <td>
                  <Link href={`/leads/${r.id}`} prefetch={false} className="font-medium text-fg hover:text-primary" onClick={(e) => e.stopPropagation()}>{r.name}</Link>
                  <p className="tnum text-xs text-fg-subtle">{r.phone}</p>
                </td>
                <td><ScoreBadge label={r.scoreLabel} score={r.score} /></td>
                <td><StatusBadge status={r.status} /></td>
                <td className="text-fg-muted">{r.city ?? "—"}</td>
                <td className="tnum text-right text-fg-muted">{r.income ? formatINR(r.income) : "—"}</td>
                {showAgent && <td className="text-fg-muted">{r.agent ?? <span className="text-fg-subtle italic">Unassigned</span>}</td>}
                <td className={cn("tnum whitespace-nowrap", r.overdue ? "font-medium text-danger" : "text-fg-muted")}>{r.followUp ? relativeTime(r.followUp) : "—"}</td>
                <td><ChevronRight className="h-4 w-4 text-fg-subtle" aria-hidden /></td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>

      {/* Mobile */}
      <ul className="space-y-2 md:hidden">
        {rows.map((r) => (
          <li key={r.id} className={cn("flex items-stretch gap-2 rounded-2xl border border-border bg-surface shadow-card", sel.has(r.id) && "border-primary/40 bg-primary-soft/40")}>
            {canBulk && (
              <label className="flex min-w-11 cursor-pointer items-center justify-center pl-2">
                <input type="checkbox" aria-label={`Select ${r.name}`} checked={sel.has(r.id)} onChange={() => toggle(r.id)} className="h-5 w-5 accent-[var(--primary)]" />
              </label>
            )}
            <Link href={`/leads/${r.id}`} prefetch={false} className="min-w-0 flex-1 p-3.5 active:opacity-70">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium break-words text-fg">{r.name}</p>
                  <p className="tnum text-xs text-fg-subtle">{r.phone}</p>
                </div>
                <ScoreBadge label={r.scoreLabel} score={r.score} />
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-fg-muted">
                <StatusBadge status={r.status} />
                {r.city && <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" aria-hidden />{r.city}</span>}
                {r.income ? <span className="tnum">{formatINR(r.income)}/mo</span> : null}
                {r.followUp && (
                  <span className={cn("tnum inline-flex items-center gap-1", r.overdue && "font-medium text-danger")}>
                    <Clock className="h-3 w-3" aria-hidden />{relativeTime(r.followUp)}
                  </span>
                )}
              </div>
              {showAgent && <p className="mt-1.5 text-xs text-fg-subtle">Agent: {r.agent ?? "Unassigned"}</p>}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
