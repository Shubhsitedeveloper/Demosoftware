import type { Role } from "@/lib/constants";
import { NAV } from "./nav";

/** Role-restricted pages that are not menu items. Keep in step with each page's own requireUser(roles). */
const EXTRA: { href: string; roles: Role[] }[] = [{ href: "/sales/import", roles: ["ADMIN"] }];

const RULES = [...NAV.flatMap((s) => s.items).filter((i) => i.roles).map((i) => ({ href: i.href, roles: i.roles! })), ...EXTRA]
  .sort((a, b) => b.href.length - a.href.length); // most specific first

/** The roles allowed to open a page, or null when every signed-in user may. */
export function pageRoles(pathname: string): Role[] | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  return RULES.find((r) => path === r.href || path.startsWith(`${r.href}/`))?.roles ?? null;
}

/**
 * Checked in the app layout, before the page starts streaming, so a page a role cannot open answers
 * HTTP 404 rather than a 200 page. Each page still checks its own roles too.
 */
export function canOpenPage(role: Role, pathname: string): boolean {
  const roles = pageRoles(pathname);
  return !roles || roles.includes(role);
}
