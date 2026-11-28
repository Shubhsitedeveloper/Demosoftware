"use client";

import { useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { TIMELINE_PHONE_FIRST } from "./timeline-window";

/**
 * On phones the first page shows only the latest few entries (CSS in globals.css hides the rest while
 * `data-collapsed` is set) and a "Show older" button opens the rest of the page. Wider screens see the whole page.
 */
export function TimelineShell({ collapsible, children }: { collapsible: boolean; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(collapsible);
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} className="timeline-shell" data-collapsed={collapsed || undefined}>
      {children}
      {collapsed && (
        <div className="mt-4 border-t border-border pt-3 text-center sm:hidden">
          <button
            type="button"
            onClick={() => {
              setCollapsed(false);
              // Keep the keyboard and screen-reader position: move to the first entry that was hidden.
              requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>(`ol > li:nth-child(${TIMELINE_PHONE_FIRST + 1})`)?.focus());
            }}
            className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-primary hover:bg-primary-soft"
          >
            <ChevronDown className="h-4 w-4" aria-hidden /> Show older
          </button>
        </div>
      )}
    </div>
  );
}
