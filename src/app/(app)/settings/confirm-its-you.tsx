"use client";

import { useState, useTransition } from "react";
import { ShieldCheck } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { REAUTH_REQUIRED } from "@/lib/session-core";
import { confirmItsYouAction } from "./actions";

/**
 * "Confirm it's you" before export, purge and erase: your password, plus a code when you use
 * two-step sign-in. One confirmation unlocks these on this device for 10 minutes.
 */
export function ConfirmItsYouForm({ twoStep, onConfirmed, submitLabel = "Confirm", onCancel }: { twoStep: boolean; onConfirmed: () => void; submitLabel?: string; onCancel?: () => void }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  return (
    <form
      id="confirm-its-you"
      className="space-y-4"
      action={(fd) =>
        start(async () => {
          setError("");
          const res = await confirmItsYouAction({ password: String(fd.get("password") ?? ""), code: String(fd.get("code") ?? "") || undefined });
          if (res.ok) onConfirmed();
          else setError(res.error);
        })
      }
    >
      <Field label="Your password" htmlFor="cy-pw">
        <Input id="cy-pw" name="password" type="password" required autoComplete="current-password" autoFocus aria-invalid={!!error} aria-describedby={error ? "cy-err" : undefined} />
      </Field>
      {twoStep && (
        <Field label="Code from your authenticator app" htmlFor="cy-code" hint="Or one of your recovery codes">
          <Input id="cy-code" name="code" required inputMode="numeric" autoComplete="one-time-code" maxLength={20} className="tnum tracking-widest" aria-invalid={!!error} />
        </Field>
      )}
      {error && <p id="cy-err" className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{error}</p>}
      <div className="flex justify-end gap-2">
        {onCancel && <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>Cancel</Button>}
        <Button type="submit" loading={pending}><ShieldCheck className="h-4 w-4" aria-hidden /> {submitLabel}</Button>
      </div>
    </form>
  );
}

/** The same, in a dialog: shown when a protected action answers REAUTH_REQUIRED, then the action is retried. */
export function ConfirmItsYouDialog({ open, twoStep, onClose, onConfirmed }: { open: boolean; twoStep: boolean; onClose: () => void; onConfirmed: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} className="sm:max-w-md" title="Confirm it's you" description="For your safety, enter your password before deleting customer data. You won't be asked again on this device for 10 minutes.">
      <ConfirmItsYouForm twoStep={twoStep} onCancel={onClose} onConfirmed={onConfirmed} submitLabel="Confirm and continue" />
    </Dialog>
  );
}

/**
 * For a protected action: `needsConfirm(res)` is true (and the dialog opens) when the server asked
 * for "Confirm it's you"; after confirming, `retry` runs again. Render `dialog` once.
 */
export function useConfirmItsYou(twoStep: boolean) {
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const needsConfirm = (res: { ok: boolean; error?: string }, again: () => void) => {
    if (res.ok || res.error !== REAUTH_REQUIRED) return false;
    setRetry(() => again);
    return true;
  };
  const dialog = (
    <ConfirmItsYouDialog
      open={!!retry}
      twoStep={twoStep}
      onClose={() => setRetry(null)}
      onConfirmed={() => {
        const again = retry;
        setRetry(null);
        again?.();
      }}
    />
  );
  return { needsConfirm, dialog };
}
