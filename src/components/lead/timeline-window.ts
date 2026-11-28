/** How much of a lead's timeline to show: the latest page first, then more on "Show older". Pure, for tests. */

export const TIMELINE_PAGE = 20;
/** Upper bound so a hand-edited URL cannot ask the database for everything at once. */
export const TIMELINE_MAX = 500;

/** Reads `?history=` into a whole number of items: a multiple of the page size between one page and the maximum. */
export function timelineLimit(param: string | string[] | undefined): number {
  const raw = Number(Array.isArray(param) ? param[0] : param);
  if (!Number.isFinite(raw) || raw <= TIMELINE_PAGE) return TIMELINE_PAGE;
  return Math.min(TIMELINE_MAX, Math.ceil(raw / TIMELINE_PAGE) * TIMELINE_PAGE);
}

/**
 * Newest first, cut to `limit`. A source may be read with `take: limit + 1` (newest first by the same date):
 * the first `limit` of the merged list are then still exact, and anything beyond them means there is more.
 */
export function timelineWindow<T extends { at: Date }>(items: T[], limit: number): { shown: T[]; hasOlder: boolean; nextLimit: number | null } {
  const sorted = [...items].sort((a, b) => b.at.getTime() - a.at.getTime());
  const hasOlder = sorted.length > limit;
  return {
    shown: sorted.slice(0, limit),
    hasOlder,
    nextLimit: hasOlder && limit < TIMELINE_MAX ? Math.min(TIMELINE_MAX, limit + TIMELINE_PAGE) : null,
  };
}
