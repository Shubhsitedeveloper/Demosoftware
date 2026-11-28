"use client";

import { useActionState, useState } from "react";
import { Eye, EyeOff, Lock, Mail } from "lucide-react";
import { loginAction, type LoginState } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function LoginForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, undefined);
  const [show, setShow] = useState(false);
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="next" value={next ?? ""} />
      <div className="space-y-1.5">
        <label htmlFor="email" className="text-[13px] font-medium">Email</label>
        <div className="relative">
          <Mail className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
          <Input id="email" name="email" type="email" autoComplete="username" required className="h-11 pl-9" placeholder="aap@agency.in" />
        </div>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="password" className="text-[13px] font-medium">Password</label>
        <div className="relative">
          <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
          <Input id="password" name="password" type={show ? "text" : "password"} autoComplete="current-password" required className="h-11 px-9" />
          <button type="button" onClick={() => setShow((s) => !s)} className="absolute top-1/2 right-2 grid h-8 w-8 -translate-y-1/2 cursor-pointer place-items-center rounded-md text-fg-subtle hover:text-fg" aria-label={show ? "Password chhupayein" : "Password dikhayein"}>
            {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </div>
      {state?.error && <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{state.error}</p>}
      <Button type="submit" size="lg" className="w-full" loading={pending}>Login karein</Button>
    </form>
  );
}
