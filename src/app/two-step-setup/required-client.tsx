"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Clock } from "lucide-react";
import { toast } from "sonner";
import { Card, CardBody } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { TwoStepCard } from "@/app/(app)/settings/two-step-client";
import { postponeTwoStepAction } from "@/app/(app)/settings/actions";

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

/**
 * "Remind me tomorrow": the app opens again for one day. It asks for the password (a stolen
 * cookie alone cannot reopen the app), works a few times only, and every admin is told.
 */
export function RemindTomorrow({ left, max }: { left: number; max: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [pending, start] = useTransition();
  if (left <= 0) {
    return (
      <p className="text-sm text-fg-muted">
        You have used all {max} &ldquo;Remind me tomorrow&rdquo; days. Please turn it on now using the steps above.
      </p>
    );
  }
  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" onClick={() => setOpen(true)}><Clock className="h-4 w-4" aria-hidden /> Remind me tomorrow</Button>
        <span className="text-[13px] text-fg-muted">You can do this {left} more {left === 1 ? "time" : "times"}.</span>
      </div>
    );
  }
  return (
    <form
      className="space-y-3 rounded-xl border border-border p-4"
      action={() => start(async () => {
        const res = await postponeTwoStepAction({ password });
        if (res.ok) {
          toast.success("You can use the app until this time tomorrow. Please set up two-step sign-in before then.");
          router.replace("/dashboard");
        } else toast.error(res.error);
      })}
    >
      <Field label="Your password" htmlFor="ts-later-pw" hint="So that only you can postpone this. Other admins are told.">
        <Input id="ts-later-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="max-w-72" />
      </Field>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => { setOpen(false); setPassword(""); }}>Cancel</Button>
        <Button type="submit" loading={pending} disabled={!password}>Open the app for one day</Button>
      </div>
    </form>
  );
}
