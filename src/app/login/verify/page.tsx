import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { pendingChallenge } from "@/lib/two-step";
import { VerifyForm } from "./verify-form";

export const metadata = { title: "Two-step sign-in" };

export default async function VerifyPage() {
  const pending = await pendingChallenge();
  if (!pending) redirect("/login");
  return (
    <main className="flex min-h-dvh items-center justify-center px-5 py-12">
      <div className="w-full max-w-sm">
        <span className="mb-8 grid h-10 w-10 place-items-center rounded-xl bg-primary text-on-primary"><ShieldCheck className="h-5 w-5" aria-hidden /></span>
        <h1 className="text-2xl font-semibold tracking-tight">Enter your code</h1>
        <p className="mt-1.5 mb-8 text-sm text-fg-muted">Open your authenticator app and enter the 6-digit code for this account. Lost your phone? Enter one of your recovery codes instead.</p>
        <VerifyForm />
      </div>
    </main>
  );
}
