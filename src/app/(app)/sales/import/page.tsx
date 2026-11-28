import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui/misc";
import { ReportImport } from "./import-client";

export const metadata = { title: "Import GroMo report" };

export default async function ImportPage() {
  await requireUser(["ADMIN"]);
  return (
    <div className="animate-in mx-auto max-w-5xl">
      <PageHeader
        title="Import GroMo report"
        description="GroMo has no public API, so upload its report to update the status and payout of all sales at once."
      />
      <ReportImport />
    </div>
  );
}
