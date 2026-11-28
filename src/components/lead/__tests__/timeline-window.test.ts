import { describe, expect, it } from "vitest";
import { TIMELINE_MAX, TIMELINE_PAGE, TIMELINE_PHONE_FIRST, phoneStartsCollapsed, timelineLimit, timelineWindow } from "../timeline-window";

const at = (n: number) => ({ id: String(n), at: new Date(2026, 0, 1, 0, n) });

describe("timelineLimit", () => {
  it("defaults to one page", () => {
    expect(timelineLimit(undefined)).toBe(TIMELINE_PAGE);
    expect(timelineLimit("abc")).toBe(TIMELINE_PAGE);
    expect(timelineLimit("-5")).toBe(TIMELINE_PAGE);
    expect(timelineLimit("0")).toBe(TIMELINE_PAGE);
  });
  it("rounds up to whole pages and caps the maximum", () => {
    expect(timelineLimit("40")).toBe(40);
    expect(timelineLimit("41")).toBe(60);
    expect(timelineLimit(["60", "20"])).toBe(60);
    expect(timelineLimit("100000")).toBe(TIMELINE_MAX);
    expect(timelineLimit("Infinity")).toBe(TIMELINE_PAGE);
  });
});

describe("timelineWindow", () => {
  it("shows everything when it fits", () => {
    const w = timelineWindow([at(1), at(3), at(2)], 20);
    expect(w.shown.map((i) => i.id)).toEqual(["3", "2", "1"]);
    expect(w.hasOlder).toBe(false);
    expect(w.nextLimit).toBeNull();
  });
  it("keeps the newest items and offers the next page", () => {
    const items = Array.from({ length: 25 }, (_, i) => at(i));
    const w = timelineWindow(items, 20);
    expect(w.shown).toHaveLength(20);
    expect(w.shown[0].id).toBe("24");
    expect(w.shown[19].id).toBe("5");
    expect(w.hasOlder).toBe(true);
    expect(w.nextLimit).toBe(40);
  });
  it("stops offering more at the maximum", () => {
    const items = Array.from({ length: TIMELINE_MAX + 1 }, (_, i) => at(i));
    const w = timelineWindow(items, TIMELINE_MAX);
    expect(w.hasOlder).toBe(true);
    expect(w.nextLimit).toBeNull();
  });
  it("does not change the input order", () => {
    const items = [at(1), at(2)];
    timelineWindow(items, 20);
    expect(items.map((i) => i.id)).toEqual(["1", "2"]);
  });
});

describe("phoneStartsCollapsed", () => {
  it("collapses the first page when it has more than the phone preview", () => {
    expect(phoneStartsCollapsed(TIMELINE_PHONE_FIRST + 1, TIMELINE_PAGE)).toBe(true);
    expect(phoneStartsCollapsed(TIMELINE_PAGE, TIMELINE_PAGE)).toBe(true);
  });
  it("shows everything when there is nothing to hide", () => {
    expect(phoneStartsCollapsed(0, TIMELINE_PAGE)).toBe(false);
    expect(phoneStartsCollapsed(TIMELINE_PHONE_FIRST, TIMELINE_PAGE)).toBe(false);
  });
  it("stays open once the person asked for older entries", () => {
    expect(phoneStartsCollapsed(40, TIMELINE_PAGE * 2)).toBe(false);
  });
});
