"use client";

import { useTransition } from "react";
import Link from "next/link";
import { ShieldAlert, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonClass } from "@/components/ui/button";
import { formatDate, relativeTime } from "@/lib/format";
import type { SecurityAlert } from "@/lib/security-alerts";
import { dismissSecurityAlertsAction } from "./actions";

/**
 * Shown to admins above every page: changes to admin accounts made by someone else, and a
 * reminder while their own two-step sign-in is still off (it becomes required on `twoStepDueAt`).
 */
export function SecurityNotices({ alerts, twoStepDueAt }: { alerts: SecurityAlert[]; twoStepDueAt: string | null }) {
  const [pending, start] = useTransition();
  if (!alerts.length && !twoStepDueAt) return null;
  return (
    <div className="mb-4 space-y-3">
      {alerts.length > 0 && (
        <section role="alert" aria-labelledby="sec-alert-title" className="rounded-2xl border border-warning/40 bg-warning-soft/60 p-4">
          <h2 id="sec-alert-title" className="flex items-center gap-2 text-sm font-semibold"><ShieldAlert className="h-4 w-4 text-warning" aria-hidden /> Security alert</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {alerts.map((a) => (
              <li key={a.id}>{a.sentence} <span className="text-fg-subtle" suppressHydrationWarning>{relativeTime(a.at)}</span></li>
            ))}
          </ul>
          <p className="mt-2 text-[13px] text-fg-muted">If you don&apos;t recognise this, change your password now and check the Team page.</p>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Link href="/audit?action=user" className={buttonClass("outline", "sm")}>Review in audit log</Link>
            <Button
              size="sm"
              loading={pending}
              onClick={() => start(async () => { const r = await dismissSecurityAlertsAction(); if (!r.ok) toast.error(r.error); })}
            >
              I know about this
            </Button>
          </div>
        </section>
      )}
      {twoStepDueAt && (
        <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface p-4 text-sm">
          <Smartphone className="h-4 w-4 shrink-0 text-primary" aria-hidden />
          <p className="min-w-0 flex-1" suppressHydrationWarning>
            <b>Turn on two-step sign-in by {formatDate(twoStepDueAt)}.</b> Admin accounts need it from then. It takes about 2 minutes.
          </p>
          <Link href="/settings#two-step" className={buttonClass("primary", "sm")}>Set it up</Link>
        </section>
      )}
    </div>
  );
}
