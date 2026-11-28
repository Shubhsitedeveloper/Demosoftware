"use client";

import { useRouter } from "next/navigation";
import { Card, CardBody } from "@/components/ui/card";
import { TwoStepCard } from "@/app/(app)/settings/two-step-client";

export function RequiredTwoStep() {
  const router = useRouter();
  return (
    <Card>
      <CardBody>
        <TwoStepCard enabled={false} enabledAt={null} recoveryCodesLeft={0} onFinished={() => router.replace("/dashboard")} />
      </CardBody>
    </Card>
  );
}
