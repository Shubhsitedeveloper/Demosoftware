import { describe, expect, it } from "vitest";
import { tipsView, TIPS_CLOSED, TIPS_SEEN } from "../first-run-tips-state";

describe("tipsView", () => {
  it("dismiss mode: open until closed, then hidden", () => {
    expect(tipsView(null, "dismiss")).toBe("open");
    expect(tipsView(TIPS_CLOSED, "dismiss")).toBe("hidden");
    // An unknown stored value never hides help by mistake.
    expect(tipsView("other", "dismiss")).toBe("open");
  });

  it("collapse mode: open on the first view, one line after that", () => {
    expect(tipsView(null, "collapse")).toBe("open");
    expect(tipsView(TIPS_SEEN, "collapse")).toBe("collapsed");
    // Someone who closed the old dismiss-style card keeps it out of the way, but can still open it.
    expect(tipsView(TIPS_CLOSED, "collapse")).toBe("collapsed");
  });
});
