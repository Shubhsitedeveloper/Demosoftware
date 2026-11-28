import { redirect } from "next/navigation";
import { Smartphone } from "lucide-react";
import { getSessionUser } from "@/lib/auth";
import { twoStepStatus } from "@/lib/two-step";
import { logoutAction } from "@/app/login/actions";
import { Button } from "@/components/ui/button";
import { RequiredTwoStep } from "./required-client";

export const metadata = { title: "Turn on two-step sign-in" };

/**
 * Standalone (outside the app shell), like /change-password: once an admin's grace period is over
 * every page sends them here until two-step sign-in is on. Nothing is locked: the setup works from
 * this page, with the password they just signed in with and a free authenticator app.
 */
export default async function TwoStepSetupPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/two-step-setup");
  if (user.mustChangePassword) redirect("/change-password");
  if (user.role !== "ADMIN") redirect("/dashboard");
  const status = await twoStepStatus(user.id);
  if (status.enabled) redirect("/dashboard");
  return (
    <main className="flex min-h-dvh justify-center px-5 py-12">
      <div className="w-full max-w-lg">
        <span className="mb-8 grid h-10 w-10 place-items-center rounded-xl bg-primary text-on-primary"><Smartphone className="h-5 w-5" aria-hidden /></span>
        <h1 className="text-2xl font-semibold tracking-tight">One more step to keep your agency safe</h1>
        <p className="mt-1.5 text-sm text-fg-muted">
          Admin accounts can see every customer&apos;s phone number, so they now need two-step sign-in. After your password you
          will also enter a 6-digit code from an app on your phone. It takes about 2 minutes.
        </p>
        <ul className="mt-4 mb-8 list-disc space-y-1 pl-5 text-sm text-fg-muted">
          <li>Install a free app first: <b>Google Authenticator</b> or <b>Microsoft Authenticator</b> from the Play Store or App Store.</li>
          <li>You will get recovery codes at the end. Keep them safe: they let you in if you lose your phone.</li>
          <li>Stuck? Ask your developer. They can postpone this for you. Your data is safe and nothing is deleted.</li>
        </ul>
        <RequiredTwoStep />
        <div className="mt-6 flex justify-end text-[13px]">
          <form action={logoutAction}>
            <Button type="submit" variant="ghost" size="sm">Sign out</Button>
          </form>
        </div>
      </div>
    </main>
  );
}
