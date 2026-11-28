import { requireUser } from "@/lib/auth";
import { canManage } from "@/lib/access";
import { BackLink, PageHeader } from "@/components/ui/misc";
import { assignableUsers } from "../_list/queries";
import { LeadForm } from "./lead-form";

export const metadata = { title: "New lead" };

export default async function NewLeadPage() {
  const user = await requireUser();
  const manage = canManage(user);
  const agents = manage ? await assignableUsers(user) : [];
  return (
    <div className="animate-in mx-auto max-w-3xl">
      <BackLink href="/leads">Leads</BackLink>
      <PageHeader title="New lead" description="Duplicate numbers are checked automatically." />
      <LeadForm agents={agents} canAssign={manage} />
    </div>
  );
}
