"use client";

import { cn } from "@/components/ui/cn";

export function Chip({ active, onClick, children, tone = "primary", shortcut }: {
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  tone?: "primary" | "success" | "danger" | "warning";
  shortcut?: string;
}) {
  const on = {
    primary: "border-primary bg-primary-soft text-primary",
    success: "border-success bg-success-soft text-success",
    danger: "border-danger bg-danger-soft text-danger",
    warning: "border-warning bg-warning-soft text-warning",
  }[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex min-h-11 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-center text-[13px] leading-tight font-medium md:min-h-10 transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97]",
        active ? on : "border-border-strong bg-surface text-fg-muted hover:border-fg-subtle hover:text-fg",
      )}
    >
      {children}
      {shortcut && <kbd className="hidden rounded border border-current/30 px-1 font-mono text-[10px] opacity-60 lg:inline">{shortcut}</kbd>}
    </button>
  );
}
