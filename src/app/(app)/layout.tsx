import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canOpenPage } from "@/components/shell/page-access";
import { AppShell } from "@/components/shell/app-shell";
import { getSetting } from "@/lib/settings";
import { db } from "@/lib/db";
import { securityAlertsFor } from "@/lib/security-alerts";
import { TWO_STEP_BANNER_COOKIE, twoStepBannerState } from "@/lib/session-core";
import { SecurityNotices } from "./team/security-notices";

async function twoStepBanner(dueAt: Date | null | undefined) {
  return twoStepBannerState(dueAt, "/dashboard", (await cookies()).get(TWO_STEP_BANNER_COOKIE)?.value, Date.now());
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  // Checked here, above the loading boundary, so the response is a real 404 (pages stream after a 200).
  const path = (await headers()).get("x-pathname");
  if (path && !canOpenPage(user.role, path)) notFound();
  const [agency, followupsDue, alerts] = await Promise.all([
    getSetting("agencyName"),
    db.lead.count({ where: { assignedToId: user.id, nextFollowUpAt: { lte: new Date() }, status: { notIn: ["APPROVED", "REJECTED", "NOT_INTERESTED"] } } }),
    // Admins: changes to admin accounts made anywhere but this session (see src/lib/security-alerts.ts).
    user.role === "ADMIN"
      ? db.user.findUnique({ where: { id: user.id }, select: { alertsSeenAt: true } }).then((u) => securityAlertsFor(user.id, u?.alertsSeenAt ?? null, user.sessionId))
      : Promise.resolve([]),
  ]);
  // The two-step reminder: "Remind me tomorrow" hides it for the day (not in the last 2 days). Which
  // pages show it (dashboard and Settings) is decided in the browser, since this layout is not
  // rendered again when the user moves between pages.
  const banner = await twoStepBanner(user.twoStepDueAt);
  return (
    <AppShell user={{ name: user.name, role: user.role, email: user.email }} agency={agency} followupsDue={followupsDue}>
      <SecurityNotices
        alerts={alerts}
        twoStepDueAt={banner.show ? (user.twoStepDueAt?.toISOString() ?? null) : null}
        canHide={banner.canHide}
      />
      {children}
    </AppShell>
  );
}
