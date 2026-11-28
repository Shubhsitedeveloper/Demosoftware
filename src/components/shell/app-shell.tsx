"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Menu, X, LogOut, Moon, Sun, CreditCard, LayoutGrid, Circle, LayoutDashboard, PhoneCall, Users, AlarmClock,
  BadgeIndianRupee, Wallet, Trophy, Sparkles, UserCog, ShieldCheck, Settings, type LucideIcon,
} from "lucide-react";
import { NAV } from "./nav";
import type { Role } from "@/lib/constants";
import { ROLE_LABEL } from "@/lib/constants";
import { Avatar } from "@/components/ui/misc";
import { cn } from "@/components/ui/cn";
import { logoutAction } from "@/app/login/actions";

type Props = { user: { name: string; role: Role; email: string }; agency: string; children: React.ReactNode; followupsDue: number };

const ICONS: Record<string, LucideIcon> = {
  LayoutDashboard, PhoneCall, Users, AlarmClock, BadgeIndianRupee, Wallet, Trophy, Sparkles, CreditCard, UserCog, ShieldCheck, Settings,
};

function Icon({ name, className }: { name: string; className?: string }) {
  const C = ICONS[name] ?? Circle;
  return <C className={className} aria-hidden />;
}

function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  return (
    <button
      type="button"
      onClick={() => {
        const next = !dark;
        setDark(next);
        document.documentElement.classList.toggle("dark", next);
        try { localStorage.setItem("theme", next ? "dark" : "light"); } catch {}
      }}
      className="grid h-9 w-9 cursor-pointer place-items-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg"
      aria-label={dark ? "Light mode" : "Dark mode"}
    >
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}

export function AppShell({ user, agency, children, followupsDue }: Props) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  const sections = NAV.map((s) => ({ ...s, items: s.items.filter((i) => !i.roles || i.roles.includes(user.role)) })).filter((s) => s.items.length);
  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");
  const mobileItems = NAV.flatMap((s) => s.items).filter((i) => i.mobile);

  const sidebar = (
    <nav className="flex h-full flex-col" aria-label="Main">
      <div className="flex h-16 items-center gap-2.5 px-5">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary text-on-primary">
          <CreditCard className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0 leading-tight">
          <p className="truncate text-sm font-semibold text-fg">{agency}</p>
          <p className="text-[11px] text-fg-subtle">GroMo Sales CRM</p>
        </div>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto px-3 py-2">
        {sections.map((s) => (
          <div key={s.section}>
            <p className="px-3 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-fg-subtle">{s.section}</p>
            <ul className="space-y-0.5">
              {s.items.map((i) => (
                <li key={i.href}>
                  <Link
                    href={i.href}
                    aria-current={isActive(i.href) ? "page" : undefined}
                    className={cn(
                      "group flex h-9 items-center gap-3 rounded-lg px-3 text-sm transition-colors",
                      isActive(i.href) ? "bg-primary-soft font-medium text-primary" : "text-fg-muted hover:bg-surface-2 hover:text-fg",
                    )}
                  >
                    <Icon name={i.icon} className="h-4 w-4" />
                    <span className="flex-1">{i.label}</span>
                    {i.href === "/followups" && followupsDue > 0 && (
                      <span className="tnum rounded-full bg-danger px-1.5 text-[11px] font-semibold text-white">{followupsDue}</span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-border p-3">
        <div className="flex items-center gap-3 rounded-xl px-2 py-2">
          <Avatar name={user.name} />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-sm font-medium text-fg">{user.name}</p>
            <p className="text-xs text-fg-subtle">{ROLE_LABEL[user.role]}</p>
          </div>
          <ThemeToggle />
          <form action={logoutAction}>
            <button className="grid h-9 w-9 cursor-pointer place-items-center rounded-lg text-fg-muted hover:bg-danger-soft hover:text-danger" aria-label="Logout">
              <LogOut className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>
    </nav>
  );

  return (
    <div className="min-h-dvh">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-border bg-surface lg:block">{sidebar}</aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-surface/90 px-4 backdrop-blur lg:hidden">
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-primary text-on-primary">
            <CreditCard className="h-3.5 w-3.5" aria-hidden />
          </span>
          <span className="text-sm font-semibold">{agency}</span>
        </div>
        <button onClick={() => setOpen(true)} className="grid h-10 w-10 cursor-pointer place-items-center rounded-lg hover:bg-surface-2" aria-label="Menu kholein">
          <Menu className="h-5 w-5" />
        </button>
      </header>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
          <button className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" aria-label="Menu band karein" onClick={() => setOpen(false)} />
          <div className="animate-in absolute inset-y-0 right-0 w-[82%] max-w-xs border-l border-border bg-surface shadow-pop">
            <button onClick={() => setOpen(false)} className="absolute top-3 right-3 z-10 grid h-10 w-10 cursor-pointer place-items-center rounded-lg hover:bg-surface-2" aria-label="Band karein">
              <X className="h-5 w-5" />
            </button>
            {sidebar}
          </div>
        </div>
      )}

      <main className="lg:pl-64">
        <div className="mx-auto max-w-7xl px-4 pt-5 pb-28 sm:px-6 lg:px-8 lg:pt-8 lg:pb-12">{children}</div>
      </main>

      {/* Mobile bottom nav */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 backdrop-blur lg:hidden" aria-label="Quick">
        <ul className="grid grid-cols-5">
          {mobileItems.slice(0, 4).map((i) => (
            <li key={i.href}>
              <Link href={i.href} className={cn("relative flex h-16 flex-col items-center justify-center gap-1 text-[11px]", isActive(i.href) ? "font-medium text-primary" : "text-fg-subtle")}>
                <Icon name={i.icon} className="h-5 w-5" />
                {i.label}
                {i.href === "/followups" && followupsDue > 0 && (
                  <span className="tnum absolute top-2 right-[calc(50%-18px)] rounded-full bg-danger px-1 text-[10px] font-semibold text-white">{followupsDue}</span>
                )}
              </Link>
            </li>
          ))}
          <li>
            <button onClick={() => setOpen(true)} className="flex h-16 w-full cursor-pointer flex-col items-center justify-center gap-1 text-[11px] text-fg-subtle">
              <LayoutGrid className="h-5 w-5" aria-hidden />
              More
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}
