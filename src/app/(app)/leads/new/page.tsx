import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { canManage } from "@/lib/access";
import { PageHeader } from "@/components/ui/misc";
import { assignableUsers } from "../_list/queries";
import { LeadForm } from "./lead-form";

export const metadata = { title: "New lead" };

export default async function NewLeadPage() {
  const user = await requireUser();
  const manage = canManage(user);
  const agents = manage ? await assignableUsers(user) : [];
  return (
    <div className="animate-in mx-auto max-w-3xl">
      <Link href="/leads" className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="h-4 w-4" aria-hidden /> Leads</Link>
      <PageHeader title="New lead" description="Duplicate numbers are checked automatically." />
      <LeadForm agents={agents} canAssign={manage} />
    </div>
  );
}
