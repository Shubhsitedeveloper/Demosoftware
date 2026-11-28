import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { canManage } from "@/lib/access";
import { PageHeader } from "@/components/ui/misc";
import { assignableUsers } from "../_list/queries";
import { Importer } from "./importer";

export const metadata = { title: "Import leads" };

export default async function ImportPage() {
  const user = await requireUser();
  const manage = canManage(user);
  const agents = manage ? await assignableUsers(user) : [];
  return (
    <div className="animate-in mx-auto max-w-5xl">
      <Link href="/leads" className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="h-4 w-4" aria-hidden /> Leads</Link>
      <PageHeader
        title="Import leads"
        description={manage ? "Add leads in bulk from a CSV file. Duplicate numbers are skipped automatically." : "Add leads from a CSV file. All leads are assigned to you. Duplicates are skipped automatically."}
      />
      <Importer agents={agents} canAssign={manage} />
    </div>
  );
}
