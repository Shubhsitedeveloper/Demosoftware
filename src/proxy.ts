import { NextResponse, type NextRequest } from "next/server";
import { isSecureCookieEnv, sessionCookieName } from "@/lib/session-core";

const PUBLIC = ["/login", "/_next", "/favicon", "/manifest", "/icon", "/api/health"];

/**
 * Strict, nonce-based Content-Security-Policy (on by default; CSP_STRICT="false" turns it off).
 * A fresh nonce per request means injected inline scripts cannot run. It is sent
 * in addition to the baseline policy from next.config.ts, and browsers enforce both.
 * Verified in a production build: every page loads with no CSP violations.
 */
// sha256 of the tiny inline theme script in src/app/layout.tsx (update this if that script changes).
const THEME_SCRIPT_HASH = "'sha256-Pi5sjuXquUWfdQfRCOw/PSYj/daitMiZM6ii4shWqRA='";
const STRICT = process.env.CSP_STRICT !== "false";
// Only the cookie name the server reads counts (with Secure cookies, an unprefixed one is ignored).
const SESSION_COOKIE = sessionCookieName(isSecureCookieEnv(process.env));

function strictCsp(nonce: string) {
  const dev = process.env.NODE_ENV !== "production";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${THEME_SCRIPT_HASH}${dev ? " 'unsafe-eval'" : ""}`,
    // Charts and toasts set inline style attributes, so styles stay 'unsafe-inline'.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

function pass(req: NextRequest) {
  const isPage = !req.nextUrl.pathname.startsWith("/api/") && !req.nextUrl.pathname.startsWith("/_next");
  if (!isPage) return NextResponse.next();
  const headers = new Headers(req.headers);
  // Always overwritten here, never taken from the client: lets the app layout answer 404 for pages a role cannot open.
  headers.set("x-pathname", req.nextUrl.pathname);
  if (!STRICT) return NextResponse.next({ request: { headers } });
  const nonce = btoa(crypto.randomUUID());
  const csp = strictCsp(nonce);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp); // Next.js reads the nonce from here while rendering
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

/** Cheap gate: bounce requests without a session cookie. Real checks happen server-side. */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((p) => pathname.startsWith(p))) return pass(req);
  if (!req.cookies.get(SESSION_COOKIE)?.value) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname)}`;
    return NextResponse.redirect(url);
  }
  return pass(req);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
