import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { canManage } from "@/lib/access";
import { PageHeader } from "@/components/ui/misc";
import { assignableUsers } from "../_list/queries";
import { Importer } from "./importer";

export const metadata = { title: "Leads import" };

export default async function ImportPage() {
  const user = await requireUser();
  const manage = canManage(user);
  const agents = manage ? await assignableUsers(user) : [];
  return (
    <div className="animate-in mx-auto max-w-5xl">
      <Link href="/leads" className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="h-4 w-4" aria-hidden /> Leads</Link>
      <PageHeader
        title="Leads import karein"
        description={manage ? "CSV se ek saath leads daalein. Duplicate numbers apne aap skip honge." : "CSV se leads daalein. Sab leads aapko assign honge. Duplicate apne aap skip honge."}
      />
      <Importer agents={agents} canAssign={manage} />
    </div>
  );
}
