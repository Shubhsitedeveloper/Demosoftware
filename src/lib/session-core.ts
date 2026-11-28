/**
 * Pure helpers for session and sign-in cookies (no Next.js imports), shared by
 * the server code and src/proxy.ts, and unit tested.
 */

/** Plain-http name (also the name used before the __Host- prefix; only cleared, never read, when Secure). */
export const LEGACY_SESSION_COOKIE = "gcrm_session";
/** __Host- makes the browser refuse the cookie unless it is Secure, Path=/ and has no Domain. */
export const HOST_SESSION_COOKIE = "__Host-gcrm_session";
export const SESSION_COOKIE_NAMES = [HOST_SESSION_COOKIE, LEGACY_SESSION_COOKIE] as const;

export const LEGACY_CHALLENGE_COOKIE = "gcrm_2fa";
export const HOST_CHALLENGE_COOKIE = "__Host-gcrm_2fa";

export function isSecureCookieEnv(env: { COOKIE_SECURE?: string; NODE_ENV?: string }): boolean {
  return env.COOKIE_SECURE ? env.COOKIE_SECURE === "true" : env.NODE_ENV === "production";
}

export function sessionCookieName(secure: boolean): string {
  return secure ? HOST_SESSION_COOKIE : LEGACY_SESSION_COOKIE;
}

export function challengeCookieName(secure: boolean): string {
  return secure ? HOST_CHALLENGE_COOKIE : LEGACY_CHALLENGE_COOKIE;
}

/**
 * The session token from a cookie jar. With Secure cookies only the __Host- cookie is
 * read: an unprefixed cookie can be planted from a sibling subdomain, so accepting it
 * would undo the prefix's protection. On plain http only the unprefixed name is used
 * (browsers drop __Host- cookies there anyway).
 */
export function readSessionToken(get: (name: string) => string | undefined, secure: boolean): string | undefined {
  return get(sessionCookieName(secure)) || undefined;
}

/** The two-step challenge token, read the same way as the session token. */
export function readChallengeToken(get: (name: string) => string | undefined, secure: boolean): string | undefined {
  return get(challengeCookieName(secure)) || undefined;
}

/** Only same-origin relative paths: blocks "//host", "/\\host" and control characters (browsers treat "\\" as "/"). */
export function safeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
  return next && /^\/(?![/\\])/.test(next) && !/[\\\x00-\x1f]/.test(next) ? next : fallback;
}

// ---------- Two-step sign-in for admins, and "Confirm it's you" ----------

/** Days an admin may use the app before two-step sign-in is required. */
export const TWO_STEP_GRACE_DAYS = 7;
/** How long one "Confirm it's you" (or a fresh sign-in) unlocks export, purge and erase. */
export const REAUTH_WINDOW_MS = 10 * 60_000;
/** The exact error a gated action returns when "Confirm it's you" is needed first. Clients match on it. */
export const REAUTH_REQUIRED = "For your safety, confirm it's you first.";

type TwoStepPolicyUser = { role: string; totpEnabledAt: Date | null; twoStepDueAt: Date | null; createdAt: Date };

/** When this account must have two-step sign-in, or null when it is not required (not an admin, or already on). */
export function twoStepDeadline(u: TwoStepPolicyUser): Date | null {
  if (u.role !== "ADMIN" || u.totpEnabledAt) return null;
  return u.twoStepDueAt ?? new Date(u.createdAt.getTime() + TWO_STEP_GRACE_DAYS * 86_400_000);
}

/** Past the grace period: the app is closed (except setting up two-step) until it is turned on. TWO_STEP_REQUIRED="false" switches this off. */
export function twoStepOverdue(deadline: Date | null, now: number, env: { TWO_STEP_REQUIRED?: string } = {}): boolean {
  if (env.TWO_STEP_REQUIRED === "false") return false;
  return !!deadline && deadline.getTime() <= now;
}

/** A new grace period starting now (an account just became admin, or its two-step was reset by someone else). */
export function newTwoStepDeadline(now: number): Date {
  return new Date(now + TWO_STEP_GRACE_DAYS * 86_400_000);
}

/** Whether a session confirmed its password recently enough for export, purge and erase. */
export function recentlyConfirmed(reauthAt: Date | null | undefined, now: number): boolean {
  return !!reauthAt && now - reauthAt.getTime() < REAUTH_WINDOW_MS && reauthAt.getTime() <= now + 60_000;
}

/** How many times an admin may press "Remind me tomorrow" on the required setup page (reset when two-step is turned on). */
export const TWO_STEP_MAX_POSTPONES = 3;
/** One "Remind me tomorrow": the app opens again for 24 hours. */
export const TWO_STEP_POSTPONE_MS = 86_400_000;
/** In its last days the reminder banner cannot be hidden. */
export const TWO_STEP_BANNER_LOCK_MS = 2 * 86_400_000;
/** Cookie that hides the two-step reminder banner for the rest of the day on this device (value: the day). */
export const TWO_STEP_BANNER_COOKIE = "gcrm_2s_later";

/** The calendar day in India (YYYY-MM-DD), so "for today" ends at midnight IST wherever the server runs. */
export function indiaDay(now: number): string {
  return new Date(now + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

/** The pages that show the two-step reminder banner: the dashboard and Settings only. */
export function showsTwoStepBanner(path: string | null | undefined): boolean {
  return /^\/(dashboard|settings)\/?$/.test(path ?? "");
}

/**
 * Whether the "Turn on two-step sign-in" banner shows on this page: only on the dashboard and
 * Settings, and not after "Remind me tomorrow" was pressed today, except in the last 2 days.
 */
export function twoStepBannerState(
  dueAt: Date | null | undefined,
  path: string | null | undefined,
  hiddenDay: string | null | undefined,
  now: number,
): { show: boolean; canHide: boolean } {
  if (!dueAt) return { show: false, canHide: false };
  const here = showsTwoStepBanner(path);
  const canHide = dueAt.getTime() - now > TWO_STEP_BANNER_LOCK_MS;
  if (!here) return { show: false, canHide };
  if (canHide && hiddenDay === indiaDay(now)) return { show: false, canHide };
  return { show: true, canHide };
}

/** Download routes behind "Confirm it's you", with the page to go back to and what the file holds. */
const EXPORT_ROUTES: Record<string, { back: string; holds: string; backLabel: string }> = {
  "/api/leads/export": { back: "/leads", holds: "every customer's full phone number", backLabel: "Back to leads" },
  "/api/earnings/export": { back: "/earnings", holds: "every agent's payout and dues", backLabel: "Back to payouts" },
};

/** For "Confirm it's you": when `next` is a download, where "back" goes (same filters) and what the file holds. */
export function exportTarget(next: string): { back: string; holds: string; backLabel: string } | null {
  const q = next.indexOf("?");
  const path = q === -1 ? next : next.slice(0, q);
  const r = EXPORT_ROUTES[path];
  return r ? { ...r, back: r.back + (q === -1 ? "" : next.slice(q)) } : null;
}
