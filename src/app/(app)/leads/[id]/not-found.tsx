import Link from "next/link";
import { SearchX } from "lucide-react";
import { EmptyState } from "@/components/ui/misc";
import { buttonClass } from "@/components/ui/button";

export default function LeadNotFound() {
  return (
    <EmptyState
      icon={SearchX}
      title="Lead not found"
      description="This lead was deleted or you do not have access to it."
      action={<Link href="/leads" className={buttonClass("outline")}>Back to leads</Link>}
    />
  );
}
