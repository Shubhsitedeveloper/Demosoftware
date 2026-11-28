"use client";

import { useActionState, useEffect, useRef } from "react";
import { forcedChangePasswordAction, type ChangePasswordState, type PasswordField } from "./actions";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

const IDS: Record<PasswordField, string> = { current: "cp-cur", next: "cp-new", confirm: "cp-conf" };

export function ChangePasswordForm({ currentLabel }: { currentLabel: string }) {
  const [state, action, pending] = useActionState<ChangePasswordState, FormData>(forcedChangePasswordAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  const bad = state?.error ? (state.field ?? "current") : null;
  // After an error, put the cursor in the field it is about, so the user sees the message right
  // under it (on a phone the keyboard stays open and the page scrolls there).
  useEffect(() => {
    if (!state?.error) return;
    const el = formRef.current?.querySelector<HTMLInputElement>(`#${IDS[state.field ?? "current"]}`);
    el?.focus();
    el?.select();
  }, [state]);
  const props = (f: PasswordField) => ({ "aria-invalid": bad === f || undefined, "aria-describedby": bad === f ? "cp-error" : undefined });
  return (
    // noValidate: the server's message (too short, no number, does not match...) shows in the alert below,
    // instead of a browser bubble that leaves the page silent.
    <form ref={formRef} action={action} noValidate className="space-y-4">
      <Field label={currentLabel} htmlFor="cp-cur">
        <Input id="cp-cur" name="current" type="password" required autoComplete="current-password" autoFocus className="h-11" {...props("current")} />
      </Field>
      <Field label="New password" htmlFor="cp-new" hint="At least 10 characters, with letters and numbers">
        <Input id="cp-new" name="next" type="password" required autoComplete="new-password" className="h-11" {...props("next")} />
      </Field>
      <Field label="Confirm new password" htmlFor="cp-conf">
        <Input id="cp-conf" name="confirm" type="password" required autoComplete="new-password" className="h-11" {...props("confirm")} />
      </Field>
      {state?.error && <p id="cp-error" className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{state.error}</p>}
      <Button type="submit" size="lg" className="w-full" loading={pending}>Save new password</Button>
    </form>
  );
}
