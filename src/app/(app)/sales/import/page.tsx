import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui/misc";
import { ReportImport } from "./import-client";

export const metadata = { title: "GroMo report upload" };

export default async function ImportPage() {
  await requireUser(["ADMIN"]);
  return (
    <div className="animate-in mx-auto max-w-5xl">
      <PageHeader
        title="GroMo report upload"
        description="GroMo ka koi public API nahi hai, isliye report upload karke sab sales ka status aur payout ek saath update karein."
      />
      <ReportImport />
    </div>
  );
}
