"use client";

import { useActionState } from "react";
import { KeyRound } from "lucide-react";
import { cancelTwoStepAction, verifyCodeAction, type LoginState } from "../actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function VerifyForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(verifyCodeAction, undefined);
  return (
    <div className="space-y-4">
      <form action={action} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <label htmlFor="code" className="text-[13px] font-medium">Code</label>
          <div className="relative">
            <KeyRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
            <Input
              id="code"
              name="code"
              inputMode="text"
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={20}
              required
              autoFocus
              aria-invalid={!!state?.error}
              aria-describedby={state?.error ? "code-error" : "code-hint"}
              className="h-11 pl-9 tnum tracking-widest"
              placeholder="123456"
            />
          </div>
          <p id="code-hint" className="text-xs text-fg-subtle">6 digits from the app, or a recovery code like ABCDE-FGHJK</p>
        </div>
        <div aria-live="assertive">
          {state?.error && <p id="code-error" className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{state.error}</p>}
        </div>
        <Button type="submit" size="lg" className="w-full" loading={pending}>Verify and sign in</Button>
      </form>
      <form action={cancelTwoStepAction}>
        <Button type="submit" variant="ghost" className="w-full">Back to sign in</Button>
      </form>
    </div>
  );
}
