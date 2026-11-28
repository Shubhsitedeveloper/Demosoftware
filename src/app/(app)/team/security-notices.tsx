"use client";

import { useTransition } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldAlert, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonClass } from "@/components/ui/button";
import { formatDate, relativeTime } from "@/lib/format";
import { showsTwoStepBanner } from "@/lib/session-core";
import type { SecurityAlert } from "@/lib/security-alerts";
import { dismissSecurityAlertsAction } from "./actions";
import { hideTwoStepBannerAction } from "../settings/actions";

/**
 * Shown to admins above the page: changes to admin accounts made anywhere but this session
 * (also from their own account on another device), and, on the dashboard and Settings only, a
 * reminder while their own two-step sign-in is still off (it becomes required on `twoStepDueAt`).
 *
 * The alert is a labelled region, not role="alert": it stays above every page until dismissed,
 * and a live region would be read out again by screen readers on each page change.
 */
export function SecurityNotices({ alerts, twoStepDueAt, canHide }: { alerts: SecurityAlert[]; twoStepDueAt: string | null; canHide: boolean }) {
  const [pending, start] = useTransition();
  const [hiding, startHide] = useTransition();
  const path = usePathname();
  const showTwoStep = !!twoStepDueAt && showsTwoStepBanner(path);
  if (!alerts.length && !showTwoStep) return null;
  return (
    <div className="mb-4 space-y-3">
      {alerts.length > 0 && (
        <section aria-labelledby="sec-alert-title" className="rounded-2xl border border-warning/40 bg-warning-soft/60 p-4">
          <h2 id="sec-alert-title" className="flex items-center gap-2 text-sm font-semibold"><ShieldAlert className="h-4 w-4 text-warning" aria-hidden /> Security alert</h2>
          <ul className="mt-2 space-y-2 text-sm">
            {alerts.map((a) => (
              <li key={a.id}>
                {a.sentence} <span className="text-fg-subtle" suppressHydrationWarning>{relativeTime(a.at)}</span>
                {(a.from || a.ownAccount) && (
                  <span className="block text-[13px] text-fg-muted">
                    {a.ownAccount ? "Done with your account on another device" : "From"}
                    {a.from ? `${a.ownAccount ? ": " : " "}${a.from}` : ""}.
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[13px] text-fg-muted">
            If you don&apos;t recognise this, change your password now, sign out devices you don&apos;t know in{" "}
            <Link href="/settings#devices" className="underline">Settings</Link>, and check the Team page.
          </p>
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
      {showTwoStep && (
        <section aria-label="Two-step sign-in reminder" className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface p-4 text-sm">
          <Smartphone className="h-4 w-4 shrink-0 text-primary" aria-hidden />
          <p className="min-w-[12rem] flex-1" suppressHydrationWarning>
            <b>Turn on two-step sign-in by {formatDate(twoStepDueAt)}.</b> Admin accounts need it from then. It takes about 2 minutes.
          </p>
          <div className="flex flex-wrap gap-2">
            {canHide && (
              <Button
                variant="ghost"
                size="sm"
                loading={hiding}
                onClick={() => startHide(async () => { const r = await hideTwoStepBannerAction(); if (!r.ok) toast.error(r.error); })}
              >
                Remind me tomorrow
              </Button>
            )}
            <Link href="/settings#two-step" className={buttonClass("primary", "sm")}>Set it up</Link>
          </div>
        </section>
      )}
    </div>
  );
}
