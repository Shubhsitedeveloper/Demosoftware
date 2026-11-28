import { describe, expect, it } from "vitest";
import {
  challengeCookieName,
  HOST_SESSION_COOKIE,
  isSecureCookieEnv,
  LEGACY_SESSION_COOKIE,
  readChallengeToken,
  readSessionToken,
  safeNextPath,
  sessionCookieName,
} from "@/lib/session-core";

describe("session cookie", () => {
  it("is Secure in production unless COOKIE_SECURE says otherwise", () => {
    expect(isSecureCookieEnv({ NODE_ENV: "production" })).toBe(true);
    expect(isSecureCookieEnv({ NODE_ENV: "development" })).toBe(false);
    expect(isSecureCookieEnv({ NODE_ENV: "production", COOKIE_SECURE: "false" })).toBe(false);
    expect(isSecureCookieEnv({ NODE_ENV: "development", COOKIE_SECURE: "true" })).toBe(true);
  });

  it("uses the __Host- prefix only when Secure (plain http keeps working)", () => {
    expect(sessionCookieName(true)).toBe("__Host-gcrm_session");
    expect(sessionCookieName(false)).toBe("gcrm_session");
    expect(challengeCookieName(true)).toBe("__Host-gcrm_2fa");
    expect(challengeCookieName(false)).toBe("gcrm_2fa");
  });

  it("reads only the __Host- cookie when Secure (an unprefixed one could be planted from a subdomain)", () => {
    const jar = (c: Record<string, string>) => (n: string) => c[n];
    expect(readSessionToken(jar({ [HOST_SESSION_COOKIE]: "new", [LEGACY_SESSION_COOKIE]: "old" }), true)).toBe("new");
    expect(readSessionToken(jar({ [LEGACY_SESSION_COOKIE]: "planted" }), true)).toBeUndefined();
    expect(readSessionToken(jar({ [HOST_SESSION_COOKIE]: "" }), true)).toBeUndefined();
    expect(readSessionToken(jar({}), true)).toBeUndefined();
  });

  it("reads the two-step challenge cookie the same way", () => {
    const jar = (c: Record<string, string>) => (n: string) => c[n];
    expect(readChallengeToken(jar({ "__Host-gcrm_2fa": "a", gcrm_2fa: "b" }), true)).toBe("a");
    expect(readChallengeToken(jar({ gcrm_2fa: "b" }), true)).toBeUndefined();
    expect(readChallengeToken(jar({ "__Host-gcrm_2fa": "a", gcrm_2fa: "b" }), false)).toBe("b");
  });

  it("ignores a __Host- cookie on plain http", () => {
    const get = (n: string) => ({ [HOST_SESSION_COOKIE]: "x", [LEGACY_SESSION_COOKIE]: "plain" } as Record<string, string>)[n];
    expect(readSessionToken(get, false)).toBe("plain");
  });
});

describe("safeNextPath", () => {
  it("keeps same-origin paths", () => {
    expect(safeNextPath("/leads?status=NEW")).toBe("/leads?status=NEW");
  });

  it.each(["//evil.com", "/\\evil.com", "https://evil.com", "leads", "/a\\b", "/a\nb", "", null, undefined])("falls back for %j", (v) => {
    expect(safeNextPath(v as string | null | undefined)).toBe("/dashboard");
  });
});
