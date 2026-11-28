import { describe, expect, it } from "vitest";
import { failureAudit, minutesText } from "@/lib/attempts";
import { qrPath } from "@/lib/qr";

describe("failureAudit (no audit flood)", () => {
  it("logs the first failure and the one that first goes over a limit, nothing in between", () => {
    const logged = Array.from({ length: 200 }, (_, i) => failureAudit([{ count: i + 1, limit: 10 }]).log);
    expect(logged.filter(Boolean)).toHaveLength(2);
    expect(logged[0]).toBe(true); // count 1
    expect(logged[10]).toBe(true); // count 11: throttled from here
    expect(logged[5]).toBe(false);
    expect(logged[50]).toBe(false);
  });

  it("reports throttled when any counter is over its limit", () => {
    expect(failureAudit([{ count: 2, limit: 5 }, { count: 6, limit: 5 }])).toEqual({ log: true, throttled: true });
    expect(failureAudit([{ count: 2, limit: 5 }, { count: 7, limit: 5 }])).toEqual({ log: false, throttled: true });
    expect(failureAudit([{ count: 3, limit: 5 }, null, { count: 4, limit: 40 }])).toEqual({ log: false, throttled: false });
  });

  it("logs the first failure for the account even when the device count is higher", () => {
    expect(failureAudit([{ count: 1, limit: 5 }, { count: 3, limit: 5 }]).log).toBe(true);
  });
});

describe("minutesText", () => {
  it("rounds up to whole minutes, at least one", () => {
    expect(minutesText(0)).toBe("1 minute");
    expect(minutesText(61)).toBe("2 minutes");
    expect(minutesText(900)).toBe("15 minutes");
  });
});

describe("qrPath (two-step setup QR as inline SVG)", () => {
  const uri = "otpauth://totp/GroMo%20CRM:owner%40agency.in?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=GroMo%20CRM&algorithm=SHA1&digits=6&period=30";

  it("draws a square grid with a 4-module quiet zone and only path commands", () => {
    const { size, path } = qrPath(uri);
    // QR versions are 21 + 4k modules wide, plus 4 on each side.
    expect((size - 8 - 21) % 4).toBe(0);
    expect(path).toMatch(/^(M\d+ \d+h\d+v1h-\d+z)+$/);
  });

  it("starts with the top-left finder pattern (7 dark modules)", () => {
    expect(qrPath(uri).path.startsWith("M4 4h7v1h-7z")).toBe(true);
  });

  it("is deterministic and differs for different secrets", () => {
    expect(qrPath(uri)).toEqual(qrPath(uri));
    expect(qrPath(uri.replace("JBSW", "KRSX")).path).not.toBe(qrPath(uri).path);
  });
});
