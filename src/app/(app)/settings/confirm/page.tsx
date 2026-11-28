import { ShieldCheck } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { twoStepStatus } from "@/lib/two-step";
import { safeNextPath } from "@/lib/session-core";
import { Card, CardBody } from "@/components/ui/card";
import { ConfirmStep } from "./confirm-client";

export const metadata = { title: "Confirm it's you" };

/** Where an export link lands when this device has not confirmed the password in the last 10 minutes. */
export default async function ConfirmPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const user = await requireUser();
  const { next: raw } = await searchParams;
  const next = safeNextPath(raw, "/settings");
  const exportLink = next.startsWith("/api/leads/export");
  const back = exportLink ? `/leads${next.slice("/api/leads/export".length)}` : next;
  const twoStep = await twoStepStatus(user.id);
  return (
    <div className="mx-auto w-full max-w-md py-6">
      <Card>
        <CardBody className="space-y-4">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary-soft text-primary"><ShieldCheck className="h-5 w-5" aria-hidden /></span>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Confirm it&apos;s you</h1>
            <p className="mt-1 text-sm text-fg-muted">
              {exportLink
                ? "The file has every customer's full phone number. Enter your password to download it."
                : "Enter your password to continue."}{" "}
              You won&apos;t be asked again on this device for 10 minutes.
            </p>
          </div>
          <ConfirmStep twoStep={twoStep.enabled} next={next} back={back} download={exportLink} />
        </CardBody>
      </Card>
    </div>
  );
}
