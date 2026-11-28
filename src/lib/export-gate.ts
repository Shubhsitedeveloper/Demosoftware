import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser, sessionRecentlyConfirmed, type CurrentUser } from "./auth";
import { canExport } from "./access";
import { throttleTake } from "./throttle";

/** Downloads per admin in 10 minutes, across every export (leads, payouts...). */
export const EXPORT_LIMIT = 10;
const EXPORT_WINDOW_MS = 10 * 60_000;

/**
 * The one gate in front of every file download (every src/app/api/.../export route). In order:
 * signed in (401), allowed to export (403), "Confirm it's you" in the last 10 minutes (303 to
 * /settings/confirm, which comes back here; nothing is counted until then), and a shared quota of
 * 10 downloads per 10 minutes, counted atomically so parallel requests cannot slip past it (429).
 * Returns the user, or the response to send instead.
 */
export async function exportGate(req: NextRequest, forbidden = "Only an admin can export data"): Promise<{ user: CurrentUser } | { response: NextResponse }> {
  const user = await getCurrentUser();
  if (!user) return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!canExport(user)) return { response: NextResponse.json({ error: forbidden }, { status: 403 }) };
  if (!(await sessionRecentlyConfirmed())) {
    const url = req.nextUrl.clone();
    url.pathname = "/settings/confirm";
    url.search = `?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`;
    return { response: NextResponse.redirect(url, 303) };
  }
  const quota = await throttleTake(`export:${user.id}`, EXPORT_LIMIT, EXPORT_WINDOW_MS);
  if (!quota.ok) {
    return {
      response: NextResponse.json(
        { error: "Too many downloads in a short time. Please try again in a few minutes." },
        { status: 429, headers: { "Retry-After": String(Math.max(1, quota.retryAfter)) } },
      ),
    };
  }
  return { user };
}
