import type { ReactNode } from "react";
import type { Tone } from "@/lib/constants";
import { cn } from "./cn";

const tones: Record<Tone, string> = {
  neutral: "bg-surface-2 text-fg-muted ring-border",
  muted: "bg-surface-2 text-fg-subtle ring-border",
  info: "bg-info-soft text-info ring-info/20",
  accent: "bg-accent-soft text-accent ring-accent/20",
  warning: "bg-warning-soft text-warning ring-warning/20",
  success: "bg-success-soft text-success ring-success/20",
  danger: "bg-danger-soft text-danger ring-danger/20",
};

export function Badge({ tone = "neutral", children, className, dot }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset max-w-full sm:whitespace-nowrap", tones[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

const scoreTone = { HOT: "danger", WARM: "warning", COLD: "info" } as const;
export function ScoreBadge({ label, score }: { label?: string | null; score?: number | null }) {
  if (!label) return null;
  const t = scoreTone[label as keyof typeof scoreTone] ?? "neutral";
  const text = label === "HOT" ? "Hot" : label === "WARM" ? "Warm" : "Cold";
  return (
    <Badge tone={t} dot>
      {text}
      {score != null && <span className="tnum">{score}</span>}
    </Badge>
  );
}
