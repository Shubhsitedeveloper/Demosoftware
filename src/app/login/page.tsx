import { redirect } from "next/navigation";
import { CreditCard, ShieldCheck, Sparkles, TrendingUp } from "lucide-react";
import { getSessionUser } from "@/lib/auth";
import { getSetting } from "@/lib/settings";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; expired?: string }> }) {
  const signedIn = await getSessionUser();
  if (signedIn) redirect(signedIn.mustChangePassword ? "/change-password" : "/dashboard");
  const { next, expired } = await searchParams;
  const agency = await getSetting("agencyName");
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden bg-[#0f1530] p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -top-32 -right-32 h-96 w-96 rounded-full bg-[#1f6feb] opacity-35 blur-3xl" aria-hidden />
        <div className="absolute bottom-0 left-0 h-72 w-72 rounded-full bg-[#0f8a5f] opacity-25 blur-3xl" aria-hidden />
        <div className="relative flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-white/10 ring-1 ring-white/20"><CreditCard className="h-4 w-4" aria-hidden /></span>
          <span className="font-semibold">{agency}</span>
        </div>
        <div className="relative max-w-md">
          <p className="text-4xl leading-tight font-semibold tracking-tight">Turn every call into a sale.</p>
          <p className="mt-4 text-white/70">Leads, calling, GroMo links, sales and earnings in one place. AI tells you who to call first and which card to pitch.</p>
          <ul className="mt-8 space-y-3 text-sm text-white/80">
            <li className="flex items-center gap-3"><Sparkles className="h-4 w-4 text-[#8fc4ff]" aria-hidden /> AI card suggestions and call scripts</li>
            <li className="flex items-center gap-3"><TrendingUp className="h-4 w-4 text-[#7ee2b8]" aria-hidden /> Live earnings and leaderboard</li>
            <li className="flex items-center gap-3"><ShieldCheck className="h-4 w-4 text-[#ffd28a]" aria-hidden /> Customer data encrypted and masked</li>
          </ul>
        </div>
        <p className="relative text-xs text-white/60">For authorised team members only. Every action is recorded.</p>
      </section>
      <main className="flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-on-primary"><CreditCard className="h-5 w-5" /></span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
          <p className="mt-1.5 mb-8 text-sm text-fg-muted">Sign in to your {agency} account</p>
          {expired && <p className="mb-4 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning" role="status">Your sign-in timed out. Enter your email and password again.</p>}
          <LoginForm next={next} />
          <p className="mt-6 text-center text-[13px] text-fg-muted">Forgot your password? Ask your admin to reset it.</p>
        </div>
      </main>
    </div>
  );
}
