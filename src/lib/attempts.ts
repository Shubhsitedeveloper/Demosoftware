/**
 * Pure helpers for attempt limits (no database, unit tested).
 */

export type Counted = { count: number; limit: number };

/**
 * Whether a failed attempt is written to the audit log, and whether it was over a limit.
 * Only the first failure in a window and the attempt that first goes over a limit are
 * logged, so a burst of guesses leaves two rows instead of hundreds.
 * The first entry is the main counter (the account); the others are extra limits.
 */
export function failureAudit(counters: (Counted | null | undefined)[]): { log: boolean; throttled: boolean } {
  const list = counters.filter((c): c is Counted => !!c);
  const first = list[0]?.count === 1;
  const crossed = list.some((c) => c.count === c.limit + 1);
  return { log: first || crossed, throttled: list.some((c) => c.count > c.limit) };
}

/** "3 minutes" / "1 minute" for a retry-after in seconds (at least one minute). */
export function minutesText(seconds: number): string {
  const mins = Math.max(1, Math.ceil(seconds / 60));
  return `${mins} ${mins === 1 ? "minute" : "minutes"}`;
}
