import { requireUser } from "@/lib/auth";
import { canManage } from "@/lib/access";
import { BackLink, PageHeader } from "@/components/ui/misc";
import { assignableUsers } from "../_list/queries";
import { Importer } from "./importer";

export const metadata = { title: "Import leads" };

export default async function ImportPage() {
  const user = await requireUser();
  const manage = canManage(user);
  const agents = manage ? await assignableUsers(user) : [];
  return (
    <div className="animate-in mx-auto max-w-5xl">
      <BackLink href="/leads">Leads</BackLink>
      <PageHeader
        title="Import leads"
        description={manage ? "Add leads in bulk from a CSV file. Duplicate numbers are skipped automatically." : "Add leads from a CSV file. All leads are assigned to you. Duplicates are skipped automatically."}
      />
      <Importer agents={agents} canAssign={manage} />
    </div>
  );
}
