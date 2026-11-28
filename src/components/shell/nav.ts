import type { Role } from "@/lib/constants";

export type NavItem = { href: string; label: string; icon: string; roles?: Role[]; mobile?: boolean };

export const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: "Work",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: "LayoutDashboard", mobile: true },
      { href: "/calling", label: "Calling", icon: "PhoneCall", mobile: true },
      { href: "/leads", label: "Leads", icon: "Users", mobile: true },
      { href: "/followups", label: "Follow-ups", icon: "AlarmClock", mobile: true },
      { href: "/sales", label: "Sales", icon: "BadgeIndianRupee" },
    ],
  },
  {
    section: "Money",
    items: [
      { href: "/earnings", label: "Earnings", icon: "Wallet" },
      { href: "/leaderboard", label: "Leaderboard", icon: "Trophy" },
    ],
  },
  {
    section: "Tools",
    items: [
      { href: "/ai", label: "AI Assistant", icon: "Sparkles" },
      { href: "/cards", label: "Cards & Links", icon: "CreditCard" },
    ],
  },
  {
    section: "Admin",
    items: [
      { href: "/team", label: "Team", icon: "UserCog", roles: ["ADMIN", "TEAM_LEADER"] },
      { href: "/audit", label: "Audit log", icon: "ShieldCheck", roles: ["ADMIN"] },
    ],
  },
  {
    section: "Account",
    items: [
      { href: "/settings", label: "Settings", icon: "Settings" },
    ],
  },
];
