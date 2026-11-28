import Link from "next/link";
import { redirect } from "next/navigation";
import { KeyRound } from "lucide-react";
import { getSessionUser } from "@/lib/auth";
import { logoutAction } from "@/app/login/actions";
import { Button } from "@/components/ui/button";
import { ChangePasswordForm } from "./change-password-form";

export const metadata = { title: "Change password" };

/** Standalone (outside the app shell) so it also works while a password change is required. */
export default async function ChangePasswordPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/change-password");
  const forced = user.mustChangePassword;
  return (
    <main className="flex min-h-dvh items-center justify-center px-5 py-12">
      <div className="w-full max-w-sm">
        <span className="mb-8 grid h-10 w-10 place-items-center rounded-xl bg-primary text-on-primary"><KeyRound className="h-5 w-5" aria-hidden /></span>
        <h1 className="text-2xl font-semibold tracking-tight">{forced ? "Choose your own password" : "Change password"}</h1>
        <p className="mt-1.5 mb-8 text-sm text-fg-muted">
          {forced
            ? `Your account (${user.email}) was set up with a temporary password. Choose a new one that only you know before you continue.`
            : "Changing it signs you out on all your other devices."}
        </p>
        <ChangePasswordForm currentLabel={forced ? "Temporary password" : "Current password"} />
        <div className="mt-6 flex items-center justify-between text-[13px]">
          {forced ? <span /> : <Link href="/settings" className="inline-flex min-h-11 items-center text-fg-muted underline-offset-4 hover:text-fg hover:underline">Back to settings</Link>}
          <form action={logoutAction}>
            <Button type="submit" variant="ghost" size="sm">Sign out</Button>
          </form>
        </div>
      </div>
    </main>
  );
}
