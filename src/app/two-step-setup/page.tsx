import { redirect } from "next/navigation";
import { Smartphone } from "lucide-react";
import { getSessionUser } from "@/lib/auth";
import { twoStepStatus } from "@/lib/two-step";
import { logoutAction } from "@/app/login/actions";
import { Button } from "@/components/ui/button";
import { TWO_STEP_MAX_POSTPONES } from "@/lib/session-core";
import { RemindTomorrow, RequiredTwoStep } from "./required-client";

export const metadata = { title: "Turn on two-step sign-in" };

/**
 * Standalone (outside the app shell), like /change-password: once an admin's grace period is over
 * every page sends them here until two-step sign-in is on. Nothing is locked: the setup works from
 * this page, with the password they just signed in with and a free authenticator app, and
 * "Remind me tomorrow" opens the app for a day, a few times (src/lib/two-step.ts, postponeTwoStep).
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
        <h2 className="mt-6 text-sm font-semibold">How to turn it on</h2>
        <ol className="mt-2 mb-8 list-decimal space-y-2 pl-5 text-sm text-fg-muted">
          <li>On your phone, open the <b>Play Store</b> (Android) or <b>App Store</b> (iPhone) and install <b>Google Authenticator</b>. It is free. Microsoft Authenticator works too.</li>
          <li>Below, type the password you just signed in with and tap <b>Set up two-step sign-in</b>.</li>
          <li>In the app, tap <b>+</b> and then <b>Scan a QR code</b>, and point the camera at the code on this screen. Using this same phone? Tap <b>Open in authenticator app</b> instead.</li>
          <li>The app now shows a 6-digit code for &ldquo;GroMo CRM&rdquo;. Type it here and tap <b>Turn on</b>.</li>
          <li>Save the recovery codes you are shown (tap <b>Download</b>, or write them on paper). Keep them away from your phone: they let you in if you lose it.</li>
        </ol>
        <RequiredTwoStep />
        <section aria-labelledby="ts-help" className="mt-8 space-y-3 rounded-2xl border border-border p-4">
          <h2 id="ts-help" className="text-sm font-semibold">Need help or more time?</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm text-fg-muted">
            <li>The code does not work? Check that the time on your phone is set automatically (Settings, then Date and time), and type the newest code.</li>
            <li>Your data is safe and nothing is deleted while this is waiting.</li>
            <li>Later, if you lose your phone, sign in with one of your recovery codes, or ask another admin to turn it off for you on the Team page.</li>
          </ul>
          {user.twoStepOverdue && <RemindTomorrow left={Math.max(0, TWO_STEP_MAX_POSTPONES - (user.twoStepPostpones ?? 0))} max={TWO_STEP_MAX_POSTPONES} />}
        </section>
        <div className="mt-6 flex justify-end text-[13px]">
          <form action={logoutAction}>
            <Button type="submit" variant="ghost" size="sm">Sign out</Button>
          </form>
        </div>
      </div>
    </main>
  );
}
