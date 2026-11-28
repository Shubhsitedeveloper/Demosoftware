import Link from "next/link";
import { SearchX } from "lucide-react";
import { EmptyState } from "@/components/ui/misc";
import { buttonClass } from "@/components/ui/button";

export default function LeadNotFound() {
  return (
    <EmptyState
      icon={SearchX}
      title="Lead nahi mila"
      description="Ye lead delete ho gaya hai ya aapke paas iska access nahi hai."
      action={<Link href="/leads" className={buttonClass("outline")}>Leads par wapas jaayein</Link>}
    />
  );
}
