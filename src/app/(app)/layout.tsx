import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canOpenPage } from "@/components/shell/page-access";
import { AppShell } from "@/components/shell/app-shell";
import { getSetting } from "@/lib/settings";
import { db } from "@/lib/db";
import { securityAlertsFor } from "@/lib/security-alerts";
import { SecurityNotices } from "./team/security-notices";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  // Checked here, above the loading boundary, so the response is a real 404 (pages stream after a 200).
  const path = (await headers()).get("x-pathname");
  if (path && !canOpenPage(user.role, path)) notFound();
  const [agency, followupsDue, alerts] = await Promise.all([
    getSetting("agencyName"),
    db.lead.count({ where: { assignedToId: user.id, nextFollowUpAt: { lte: new Date() }, status: { notIn: ["APPROVED", "REJECTED", "NOT_INTERESTED"] } } }),
    // Admins: changes to admin accounts made by someone else (see src/lib/security-alerts.ts).
    user.role === "ADMIN"
      ? db.user.findUnique({ where: { id: user.id }, select: { alertsSeenAt: true } }).then((u) => securityAlertsFor(user.id, u?.alertsSeenAt ?? null))
      : Promise.resolve([]),
  ]);
  return (
    <AppShell user={{ name: user.name, role: user.role, email: user.email }} agency={agency} followupsDue={followupsDue}>
      <SecurityNotices alerts={alerts} twoStepDueAt={user.twoStepDueAt?.toISOString() ?? null} />
      {children}
    </AppShell>
  );
}
