"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Menu, X, LogOut, Search, Moon, Sun, CreditCard, LayoutGrid, Circle, LayoutDashboard, PhoneCall, Users, AlarmClock,
  BadgeIndianRupee, Wallet, Trophy, Sparkles, UserCog, ShieldCheck, Settings, type LucideIcon,
} from "lucide-react";
import { NAV } from "./nav";
import { GlobalSearch } from "./global-search";
import { FollowupReminder } from "./followup-reminder";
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

function subscribeTheme(onChange: () => void) {
  const mo = new MutationObserver(onChange);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => mo.disconnect();
}

function ThemeToggle() {
  // The theme lives on <html class="dark"> (set before paint by the layout script); read it as an external store.
  const dark = useSyncExternalStore(subscribeTheme, () => document.documentElement.classList.contains("dark"), () => false);
  return (
    <button
      type="button"
      onClick={() => {
        const next = !dark;
        document.documentElement.classList.toggle("dark", next);
        try { localStorage.setItem("theme", next ? "dark" : "light"); } catch {}
      }}
      className="grid h-11 w-11 cursor-pointer place-items-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg lg:h-10 lg:w-10"
      aria-label={dark ? "Light mode" : "Dark mode"}
    >
      {dark ? <Sun className="h-4 w-4" aria-hidden /> : <Moon className="h-4 w-4" aria-hidden />}
    </button>
  );
}

export function AppShell({ user, agency, children, followupsDue: initialDue }: Props) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    // Return keyboard focus to the button that opened the menu.
    if (wasOpen.current && !open) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);
  const [searching, setSearching] = useState(false);
  // Kept live by the reminder, so the menu badge is right without a page reload.
  const [followupsDue, setFollowupsDue] = useState(initialDue);
  const onCount = useCallback((n: number) => setFollowupsDue(n), []);
  // A new page closes the menu and the search (adjusted during render, not in an effect).
  const [seenPath, setSeenPath] = useState(pathname);
  if (pathname !== seenPath) { setSeenPath(pathname); setOpen(false); setSearching(false); }
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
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
      <div className="hidden px-3 pb-2 lg:block">
        <GlobalSearch shortcut />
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
                    prefetch={false}
                    aria-current={isActive(i.href) ? "page" : undefined}
                    className={cn(
                      "group flex min-h-11 items-center gap-3 rounded-lg px-3 py-1 text-sm transition-colors lg:min-h-9",
                      isActive(i.href) ? "bg-primary-soft font-medium text-primary" : "text-fg-muted hover:bg-surface-2 hover:text-fg",
                    )}
                  >
                    <Icon name={i.icon} className="h-4 w-4" />
                    <span className="flex-1">{i.label}</span>
                    {i.href === "/followups" && followupsDue > 0 && (
                      <span className="tnum rounded-full bg-danger-solid px-1.5 text-[11px] font-semibold text-on-solid">{followupsDue}<span className="sr-only"> due</span></span>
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
            <button className="grid h-11 w-11 cursor-pointer place-items-center rounded-lg text-fg-muted hover:bg-danger-soft hover:text-danger lg:h-10 lg:w-10" aria-label="Sign out">
              <LogOut className="h-4 w-4" aria-hidden />
            </button>
          </form>
        </div>
      </div>
    </nav>
  );

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-on-primary">Skip to content</a>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-border bg-surface lg:block">{sidebar}</aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-border bg-surface/90 px-4 backdrop-blur lg:hidden">
        {searching ? (
          <>
            <GlobalSearch id="global-search-mobile" className="min-w-0 flex-1" autoFocus onDone={() => setSearching(false)} />
            <button type="button" onClick={() => setSearching(false)} className="grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-surface-2" aria-label="Close search">
              <X className="h-5 w-5" aria-hidden />
            </button>
          </>
        ) : (
          <>
            <div className="flex min-w-0 items-center gap-2">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-primary text-on-primary">
                <CreditCard className="h-3.5 w-3.5" aria-hidden />
              </span>
              <span className="truncate text-sm font-semibold">{agency}</span>
            </div>
            <div className="flex shrink-0 items-center">
              <button type="button" onClick={() => setSearching(true)} className="grid h-11 w-11 cursor-pointer place-items-center rounded-lg hover:bg-surface-2" aria-label="Search leads">
                <Search className="h-5 w-5" aria-hidden />
              </button>
              <button type="button" onClick={(e) => { opener.current = e.currentTarget; setOpen(true); }} className="grid h-11 w-11 cursor-pointer place-items-center rounded-lg hover:bg-surface-2" aria-label="Open menu">
                <Menu className="h-5 w-5" aria-hidden />
              </button>
            </div>
          </>
        )}
      </header>

      {open && (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
          onKeyDown={(e) => {
            if (e.key === "Escape") return setOpen(false);
            if (e.key !== "Tab") return;
            // Keep keyboard focus inside the menu while it is open.
            const items = [...e.currentTarget.querySelectorAll<HTMLElement>("a[href], button:not([tabindex='-1']), input")].filter((el) => el.offsetParent !== null);
            if (!items.length) return;
            const first = items[0], last = items[items.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
          }}
        >
          <button type="button" tabIndex={-1} className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" aria-label="Close menu" onClick={() => setOpen(false)} />
          <div className="animate-in absolute inset-y-0 right-0 w-[82%] max-w-xs border-l border-border bg-surface shadow-pop">
            <button type="button" autoFocus onClick={() => setOpen(false)} className="absolute top-3 right-3 z-10 grid h-11 w-11 cursor-pointer place-items-center rounded-lg hover:bg-surface-2" aria-label="Close menu">
              <X className="h-5 w-5" aria-hidden />
            </button>
            {sidebar}
          </div>
        </div>
      )}

      <main id="main" className="lg:pl-64">
        <div className="mx-auto max-w-7xl px-4 pt-5 pb-28 sm:px-6 lg:px-8 lg:pt-8 lg:pb-12">
          <FollowupReminder initialDue={initialDue} onCount={onCount} />
          {children}
        </div>
      </main>

      {/* Mobile bottom nav */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 backdrop-blur lg:hidden" aria-label="Quick">
        <ul className="grid grid-cols-5">
          {mobileItems.slice(0, 4).map((i) => (
            <li key={i.href}>
              <Link href={i.href} aria-current={isActive(i.href) ? "page" : undefined} className={cn("relative flex h-16 flex-col items-center justify-center gap-1 text-[11px]", isActive(i.href) ? "font-medium text-primary" : "text-fg-muted")}>
                <Icon name={i.icon} className="h-5 w-5" />
                {i.label}
                {i.href === "/followups" && followupsDue > 0 && (
                  <span className="tnum absolute top-2 right-[calc(50%-18px)] rounded-full bg-danger-solid px-1 text-[10px] font-semibold text-on-solid">{followupsDue > 99 ? "99+" : followupsDue}<span className="sr-only"> due</span></span>
                )}
              </Link>
            </li>
          ))}
          <li>
            <button type="button" onClick={(e) => { opener.current = e.currentTarget; setOpen(true); }} aria-haspopup="dialog" className="flex h-16 w-full cursor-pointer flex-col items-center justify-center gap-1 text-[11px] text-fg-muted">
              <LayoutGrid className="h-5 w-5" aria-hidden />
              More
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}
