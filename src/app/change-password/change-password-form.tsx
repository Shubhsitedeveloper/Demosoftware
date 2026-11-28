"use client";

import { useActionState } from "react";
import { forcedChangePasswordAction, type ChangePasswordState } from "./actions";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

export function ChangePasswordForm({ currentLabel }: { currentLabel: string }) {
  const [state, action, pending] = useActionState<ChangePasswordState, FormData>(forcedChangePasswordAction, undefined);
  const invalid = !!state?.error;
  return (
    // noValidate: the server's message (too short, no number, does not match...) shows in the alert below,
    // instead of a browser bubble that leaves the page silent.
    <form action={action} noValidate className="space-y-4">
      <Field label={currentLabel} htmlFor="cp-cur">
        <Input id="cp-cur" name="current" type="password" required autoComplete="current-password" autoFocus aria-invalid={invalid} className="h-11" />
      </Field>
      <Field label="New password" htmlFor="cp-new" hint="At least 10 characters, with letters and numbers">
        <Input id="cp-new" name="next" type="password" required autoComplete="new-password" aria-invalid={invalid} className="h-11" />
      </Field>
      <Field label="Confirm new password" htmlFor="cp-conf">
        <Input id="cp-conf" name="confirm" type="password" required autoComplete="new-password" aria-invalid={invalid} className="h-11" />
      </Field>
      <div aria-live="assertive">
        {state?.error && <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{state.error}</p>}
      </div>
      <Button type="submit" size="lg" className="w-full" loading={pending}>Save new password</Button>
    </form>
  );
}
