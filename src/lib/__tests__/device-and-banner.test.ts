import { describe, expect, it } from "vitest";
import { approxIp, deviceLine, deviceName, isMobileAgent } from "@/lib/device";
import { exportTarget, indiaDay, showsTwoStepBanner, twoStepBannerState, TWO_STEP_BANNER_LOCK_MS } from "@/lib/session-core";

const CHROME_ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";
const SAFARI_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const EDGE_WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0";
const FIREFOX_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:131.0) Gecko/20100101 Firefox/131.0";
const SAMSUNG = "Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36";

describe("deviceName", () => {
  it("names common phones and computers", () => {
    expect(deviceName(CHROME_ANDROID)).toBe("Chrome on Android");
    expect(deviceName(SAFARI_IPHONE)).toBe("Safari on iPhone");
    expect(deviceName(EDGE_WINDOWS)).toBe("Edge on Windows");
    expect(deviceName(FIREFOX_MAC)).toBe("Firefox on Mac");
    expect(deviceName(SAMSUNG)).toBe("Samsung Internet on Android");
  });
  it("falls back plainly", () => {
    expect(deviceName(null)).toBe("Unknown device");
    expect(deviceName("")).toBe("Unknown device");
    expect(deviceName("curl/8.4.0")).toBe("Unknown device");
    expect(deviceName("SomeBot Linux")).toBe("A browser on Linux");
  });
  it("knows phones", () => {
    expect(isMobileAgent(CHROME_ANDROID)).toBe(true);
    expect(isMobileAgent(EDGE_WINDOWS)).toBe(false);
  });
});

describe("approxIp", () => {
  it("hides the last part of an address", () => {
    expect(approxIp("49.36.12.201")).toBe("49.36.12.x");
    expect(approxIp("::ffff:49.36.12.201")).toBe("49.36.12.x");
    expect(approxIp("2401:4900:1c2a:abcd::1")).toBe("2401:4900:1c2a::x");
  });
  it("is null when the real IP is not known", () => {
    for (const v of [null, undefined, "", "direct", "unknown", "system", "not-an-ip"]) expect(approxIp(v)).toBeNull();
  });
  it("deviceLine joins both", () => {
    expect(deviceLine(CHROME_ANDROID, "49.36.12.201")).toBe("Chrome on Android, near IP 49.36.12.x");
    expect(deviceLine(CHROME_ANDROID, "direct")).toBe("Chrome on Android");
  });
});

describe("two-step reminder banner", () => {
  const now = Date.UTC(2026, 10, 28, 12, 0, 0);
  const far = new Date(now + 5 * 86_400_000);
  const near = new Date(now + TWO_STEP_BANNER_LOCK_MS - 1000);

  it("shows only on the dashboard and Settings", () => {
    expect(showsTwoStepBanner("/dashboard")).toBe(true);
    expect(showsTwoStepBanner("/settings")).toBe(true);
    expect(showsTwoStepBanner("/settings/")).toBe(true);
    for (const p of ["/calling", "/leads", "/settings/confirm", "/dashboardx", null]) expect(showsTwoStepBanner(p)).toBe(false);
    expect(twoStepBannerState(far, "/calling", null, now)).toEqual({ show: false, canHide: true });
    expect(twoStepBannerState(null, "/dashboard", null, now)).toEqual({ show: false, canHide: false });
  });

  it("hides for the rest of the day, but not in the last 2 days", () => {
    const today = indiaDay(now);
    expect(twoStepBannerState(far, "/dashboard", today, now)).toEqual({ show: false, canHide: true });
    expect(twoStepBannerState(far, "/dashboard", "2026-11-27", now)).toEqual({ show: true, canHide: true });
    expect(twoStepBannerState(near, "/dashboard", today, now)).toEqual({ show: true, canHide: false });
  });

  it("uses the day in India", () => {
    expect(indiaDay(Date.UTC(2026, 10, 28, 18, 29))).toBe("2026-11-28");
    expect(indiaDay(Date.UTC(2026, 10, 28, 18, 31))).toBe("2026-11-29");
  });
});

describe("exportTarget", () => {
  it("knows each download and keeps its filters for the way back", () => {
    expect(exportTarget("/api/leads/export?status=NEW")).toMatchObject({ back: "/leads?status=NEW", backLabel: "Back to leads" });
    expect(exportTarget("/api/earnings/export?month=2026-10")).toMatchObject({ back: "/earnings?month=2026-10", backLabel: "Back to payouts" });
    expect(exportTarget("/api/earnings/export")?.back).toBe("/earnings");
    expect(exportTarget("/settings")).toBeNull();
    expect(exportTarget("/api/leads/exporter")).toBeNull();
  });
});
