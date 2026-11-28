import { requireUser } from "@/lib/auth";
import { AppShell } from "@/components/shell/app-shell";
import { getSetting } from "@/lib/settings";
import { db } from "@/lib/db";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [agency, followupsDue] = await Promise.all([
    getSetting("agencyName"),
    db.lead.count({ where: { assignedToId: user.id, nextFollowUpAt: { lte: new Date() }, status: { notIn: ["APPROVED", "REJECTED", "NOT_INTERESTED"] } } }),
  ]);
  return (
    <AppShell user={{ name: user.name, role: user.role, email: user.email }} agency={agency} followupsDue={followupsDue}>
      {children}
    </AppShell>
  );
}
