/** Pure state rules for FirstRunTips (kept apart so they can be unit-tested without a browser). */
export type TipsMode = "dismiss" | "collapse";
export type TipsView = "hidden" | "open" | "collapsed";

/** Stored when a "dismiss" card is closed (also the value older versions stored). */
export const TIPS_CLOSED = "1";
/** Stored after a "collapse" card has been shown open once. */
export const TIPS_SEEN = "seen";

/** What to show, given the value in browser storage (null: nothing stored, or storage blocked). */
export function tipsView(stored: string | null, mode: TipsMode): TipsView {
  if (mode === "collapse") return stored ? "collapsed" : "open";
  return stored === TIPS_CLOSED ? "hidden" : "open";
}
