import { redirect } from "next/navigation";
import { CreditCard, ShieldCheck, Sparkles, TrendingUp } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { getSetting } from "@/lib/settings";
import { LoginForm } from "./login-form";

export const metadata = { title: "Login" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await getCurrentUser()) redirect("/dashboard");
  const { next } = await searchParams;
  const agency = await getSetting("agencyName");
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden bg-[#0f1530] p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -top-32 -right-32 h-96 w-96 rounded-full bg-[#2f4bea] opacity-40 blur-3xl" aria-hidden />
        <div className="absolute bottom-0 left-0 h-72 w-72 rounded-full bg-[#0f8a5f] opacity-25 blur-3xl" aria-hidden />
        <div className="relative flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-white/10 ring-1 ring-white/20"><CreditCard className="h-4 w-4" /></span>
          <span className="font-semibold">{agency}</span>
        </div>
        <div className="relative max-w-md">
          <h1 className="text-4xl leading-tight font-semibold tracking-tight">Har call ko sale mein badlo.</h1>
          <p className="mt-4 text-white/70">Leads, calling, GroMo links, sales aur kamaai, sab ek jagah. AI batata hai kise pehle call karna hai aur kaunsa card pitch karna hai.</p>
          <ul className="mt-8 space-y-3 text-sm text-white/80">
            <li className="flex items-center gap-3"><Sparkles className="h-4 w-4 text-[#a9b6ff]" /> AI card suggestion aur calling script</li>
            <li className="flex items-center gap-3"><TrendingUp className="h-4 w-4 text-[#7ee2b8]" /> Live earnings aur leaderboard</li>
            <li className="flex items-center gap-3"><ShieldCheck className="h-4 w-4 text-[#ffd28a]" /> Customer data encrypted aur masked</li>
          </ul>
        </div>
        <p className="relative text-xs text-white/40">Sirf authorised team members ke liye. Har action record hota hai.</p>
      </section>
      <section className="flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-on-primary"><CreditCard className="h-5 w-5" /></span>
          </div>
          <h2 className="text-2xl font-semibold tracking-tight">Wapas swagat hai 👋</h2>
          <p className="mt-1.5 mb-8 text-sm text-fg-muted">Apne {agency} account mein login karein</p>
          <LoginForm next={next} />
          <p className="mt-6 text-center text-xs text-fg-subtle">Password bhool gaye? Apne Admin se reset karwayein.</p>
        </div>
      </section>
    </div>
  );
}
