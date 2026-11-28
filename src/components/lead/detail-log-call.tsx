"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PhoneCall } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { LogCallForm } from "./log-call-form";
import { logCallAction } from "./actions";

export function DetailLogCall({ leadId, status, aiOn }: { leadId: string; status: string; aiOn: boolean }) {
  const router = useRouter();
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><PhoneCall className="h-4 w-4 text-primary" /> Call log karein</span>} description="Har call ke baad result zaroor save karein" />
      <CardBody>
        <LogCallForm
          leadId={leadId}
          status={status}
          aiOn={aiOn}
          onSubmit={async (input) => {
            const r = await logCallAction(input);
            if (!r.ok) { toast.error(r.error); return false; }
            toast.success(r.message);
            router.refresh();
            return true;
          }}
        />
      </CardBody>
    </Card>
  );
}
