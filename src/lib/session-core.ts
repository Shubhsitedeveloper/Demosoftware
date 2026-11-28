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
