import { ArrowRightLeft, CalendarClock, MessageSquareText, Phone, Send, StickyNote, UserCheck, BadgeIndianRupee } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { CALL_OUTCOME_LABEL, LEAD_STATUS_LABEL, SALE_STATUS_LABEL, SALE_STATUS_TONE, type CallOutcome, type LeadStatus, type SaleStatus } from "@/lib/constants";
import { formatDate, formatINR, relativeTime } from "@/lib/format";
import { cn } from "@/components/ui/cn";
import { MarkAppliedButton } from "./sale-applied";

export type TimelineItem =
  | { kind: "activity"; id: string; type: string; outcome: string | null; note: string | null; at: Date; by: string }
  | { kind: "sale"; id: string; status: string; product: string; earning: number; at: Date; by: string; reference: string | null };

const ICON = { CALL: Phone, WHATSAPP: MessageSquareText, NOTE: StickyNote, STATUS: ArrowRightLeft, LINK: Send, FOLLOWUP: CalendarClock, ASSIGN: UserCheck } as const;
const COLOR: Record<string, string> = {
  CALL: "bg-success-soft text-success", LINK: "bg-warning-soft text-warning", STATUS: "bg-info-soft text-info",
  FOLLOWUP: "bg-primary-soft text-primary", NOTE: "bg-surface-2 text-fg-muted", ASSIGN: "bg-accent-soft text-accent", WHATSAPP: "bg-success-soft text-success",
};

function statusText(note: string | null) {
  if (!note) return "Status changed";
  const [a, b] = note.split(" → ");
  const l = (s?: string) => (s ? LEAD_STATUS_LABEL[s as LeadStatus] ?? s : "");
  return b ? `${l(a)} → ${l(b)}` : note;
}

export function Timeline({ items }: { items: TimelineItem[] }) {
  if (!items.length) return <p className="py-8 text-center text-sm text-fg-muted">No activity yet. Make the first call.</p>;
  return (
    <ol className="relative space-y-4 before:absolute before:top-2 before:bottom-2 before:left-[15px] before:w-px before:bg-border">
      {items.map((it) => {
        if (it.kind === "sale") {
          return (
            <li key={`s-${it.id}`} className="relative flex gap-3">
              <span className="relative z-10 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-success-soft text-success ring-4 ring-surface"><BadgeIndianRupee className="h-4 w-4" /></span>
              <div className="min-w-0 flex-1 pt-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {it.product}
                  <Badge tone={SALE_STATUS_TONE[it.status as SaleStatus] ?? "neutral"}>{SALE_STATUS_LABEL[it.status as SaleStatus] ?? it.status}</Badge>
                  {it.earning > 0 && <span className="tnum text-success">{formatINR(it.earning)}</span>}
                </p>
                <p className="text-xs break-words text-fg-subtle">{it.by} · {formatDate(it.at, true)}{it.reference ? ` · Ref ${it.reference}` : ""}</p>
                {it.status === "LINK_SENT" && <MarkAppliedButton saleId={it.id} product={it.product} />}
              </div>
            </li>
          );
        }
        const Icon = ICON[it.type as keyof typeof ICON] ?? StickyNote;
        let title: string;
        switch (it.type) {
          case "CALL": title = `Call · ${it.outcome ? CALL_OUTCOME_LABEL[it.outcome as CallOutcome] ?? it.outcome : "Dialled"}`; break;
          case "STATUS": title = statusText(it.note); break;
          case "FOLLOWUP": title = it.note && !Number.isNaN(Date.parse(it.note)) ? `Follow-up set: ${formatDate(it.note, true)}` : "Follow-up set"; break;
          case "LINK": title = it.note ?? "Link sent"; break;
          case "ASSIGN": title = it.note ?? "Assigned"; break;
          default: title = "Note";
        }
        const showNote = it.note && ["CALL", "NOTE"].includes(it.type);
        return (
          <li key={it.id} className="relative flex gap-3">
            <span className={cn("relative z-10 grid h-8 w-8 shrink-0 place-items-center rounded-full ring-4 ring-surface", COLOR[it.type] ?? COLOR.NOTE)}><Icon className="h-4 w-4" /></span>
            <div className="min-w-0 flex-1 pt-1">
              <p className="text-sm font-medium">{title}</p>
              {showNote && <p className="mt-1 rounded-lg bg-surface-2 px-3 py-2 text-[13px] whitespace-pre-line text-fg">{it.note}</p>}
              <p className="mt-0.5 text-xs text-fg-subtle" title={formatDate(it.at, true)}>{it.by} · {relativeTime(it.at)}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
