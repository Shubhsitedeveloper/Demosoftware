import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canOpenPage } from "@/components/shell/page-access";
import { AppShell } from "@/components/shell/app-shell";
import { getSetting } from "@/lib/settings";
import { db } from "@/lib/db";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  // Checked here, above the loading boundary, so the response is a real 404 (pages stream after a 200).
  const path = (await headers()).get("x-pathname");
  if (path && !canOpenPage(user.role, path)) notFound();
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
