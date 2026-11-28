/**
 * Pure helpers for session and sign-in cookies (no Next.js imports), shared by
 * the server code and src/proxy.ts, and unit tested.
 */

/** Plain-http name, and the name sessions created before the __Host- prefix still use. */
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
 * The session token from a cookie jar. With Secure cookies the __Host- cookie wins,
 * and the old unprefixed one is still read so existing sign-ins keep working until
 * they expire. On plain http only the unprefixed name is used (browsers drop
 * __Host- cookies there anyway).
 */
export function readSessionToken(get: (name: string) => string | undefined, secure: boolean): string | undefined {
  return (secure ? get(HOST_SESSION_COOKIE) : undefined) ?? get(LEGACY_SESSION_COOKIE) ?? undefined;
}

/** Only same-origin relative paths: blocks "//host", "/\\host" and control characters (browsers treat "\\" as "/"). */
export function safeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
  return next && /^\/(?![/\\])/.test(next) && !/[\\\x00-\x1f]/.test(next) ? next : fallback;
}
