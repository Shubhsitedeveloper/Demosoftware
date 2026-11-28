import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  base32Decode,
  base32Encode,
  consumeRecoveryCode,
  generateRecoveryCodes,
  generateTotpSecret,
  hotp,
  looksLikeRecoveryCode,
  normalizeRecoveryCode,
  otpauthUri,
  totp,
  verifyTotp,
  type TotpAlgorithm,
} from "@/lib/totp";

// RFC 6238 Appendix B: seeds are ASCII "1234567890" repeated to the key length of each hash.
const seed = (len: number) => Buffer.from("1234567890".repeat(7).slice(0, len), "ascii");
const KEYS: Record<TotpAlgorithm, Buffer> = { sha1: seed(20), sha256: seed(32), sha512: seed(64) };
const VECTORS: [number, string, TotpAlgorithm][] = [
  [59, "94287082", "sha1"], [59, "46119246", "sha256"], [59, "90693936", "sha512"],
  [1111111109, "07081804", "sha1"], [1111111109, "68084774", "sha256"], [1111111109, "25091201", "sha512"],
  [1111111111, "14050471", "sha1"], [1111111111, "67062674", "sha256"], [1111111111, "99943326", "sha512"],
  [1234567890, "89005924", "sha1"], [1234567890, "91819424", "sha256"], [1234567890, "93441116", "sha512"],
  [2000000000, "69279037", "sha1"], [2000000000, "90698825", "sha256"], [2000000000, "38618901", "sha512"],
  [20000000000, "65353130", "sha1"], [20000000000, "77737706", "sha256"], [20000000000, "47863826", "sha512"],
];

describe("TOTP (RFC 6238)", () => {
  it.each(VECTORS)("T=%i gives %s with %s", (seconds, expected, algorithm) => {
    expect(totp(KEYS[algorithm], seconds * 1000, { digits: 8, algorithm })).toBe(expected);
  });

  it("6-digit codes are the last 6 digits of the 8-digit ones", () => {
    expect(totp(KEYS.sha1, 59_000)).toBe("287082");
    expect(totp(KEYS.sha1, 1111111109_000)).toBe("081804");
  });
});

describe("HOTP (RFC 4226 Appendix D)", () => {
  const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  it.each(expected.map((code, counter) => [counter, code]))("counter %i gives %s", (counter, code) => {
    expect(hotp(KEYS.sha1, counter as number)).toBe(code);
  });
});

describe("base32 (RFC 4648)", () => {
  it.each([["", ""], ["f", "MY"], ["fo", "MZXQ"], ["foo", "MZXW6"], ["foob", "MZXW6YQ"], ["fooba", "MZXW6YTB"], ["foobar", "MZXW6YTBOI"]])("%s <-> %s", (plain, enc) => {
    expect(base32Encode(Buffer.from(plain))).toBe(enc);
    expect(base32Decode(enc).toString()).toBe(plain);
  });

  it("decodes what people paste: lower case, spaces, padding", () => {
    expect(base32Decode("mzxw 6ytb oi======").toString()).toBe("foobar");
  });

  it("rejects characters outside the alphabet", () => {
    expect(() => base32Decode("MZXW1")).toThrow();
  });

  it("new secrets are 160 bits and round-trip", () => {
    const s = generateTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(s)).toHaveLength(20);
    expect(generateTotpSecret()).not.toBe(s);
  });
});

describe("verifyTotp", () => {
  const key = KEYS.sha1;
  const now = 1111111111_000; // step 37037037
  const step = Math.floor(now / 30_000);

  it("accepts the current code and returns its step", () => {
    expect(verifyTotp(key, totp(key, now), now)).toBe(step);
  });

  it("allows one step of clock drift either way, not two", () => {
    expect(verifyTotp(key, totp(key, now - 30_000), now)).toBe(step - 1);
    expect(verifyTotp(key, totp(key, now + 30_000), now)).toBe(step + 1);
    expect(verifyTotp(key, totp(key, now - 60_000), now)).toBeNull();
    expect(verifyTotp(key, totp(key, now + 60_000), now)).toBeNull();
  });

  it("ignores spaces but rejects anything that is not 6 digits", () => {
    const c = totp(key, now);
    expect(verifyTotp(key, `${c.slice(0, 3)} ${c.slice(3)}`, now)).toBe(step);
    expect(verifyTotp(key, "12345", now)).toBeNull();
    expect(verifyTotp(key, "abcdef", now)).toBeNull();
    expect(verifyTotp(key, "", now)).toBeNull();
  });

  it("refuses a code from a step that was already used (no replay)", () => {
    const c = totp(key, now);
    expect(verifyTotp(key, c, now, { afterStep: step })).toBeNull();
    expect(verifyTotp(key, c, now, { afterStep: step - 1 })).toBe(step);
    // An older code is refused once a newer one has been accepted.
    expect(verifyTotp(key, totp(key, now - 30_000), now, { afterStep: step })).toBeNull();
  });

  it("refuses a code from another secret", () => {
    expect(verifyTotp(KEYS.sha256, totp(key, now), now)).toBeNull();
  });
});

describe("otpauthUri", () => {
  it("builds a URI authenticator apps accept", () => {
    const uri = otpauthUri("GroMo CRM", "admin@agency.in", "JBSWY3DPEHPK3PXP");
    expect(uri.startsWith("otpauth://totp/GroMo%20CRM:admin%40agency.in?")).toBe(true);
    const params = new URL(uri).searchParams;
    expect(params.get("secret")).toBe("JBSWY3DPEHPK3PXP");
    expect(params.get("issuer")).toBe("GroMo CRM");
    expect(params.get("digits")).toBe("6");
    expect(params.get("period")).toBe("30");
    expect(params.get("algorithm")).toBe("SHA1");
  });
});

describe("recovery codes", () => {
  const hash = (s: string) => createHash("sha256").update(s).digest("hex");

  it("makes 8 distinct, readable codes", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const c of codes) {
      expect(c).toMatch(/^[2-9A-HJKMNP-Z]{5}-[2-9A-HJKMNP-Z]{5}$/);
      expect(looksLikeRecoveryCode(c)).toBe(true);
    }
  });

  it("normalizes case, spaces and dashes", () => {
    expect(normalizeRecoveryCode(" abcde-fghjk ")).toBe("ABCDEFGHJK");
    expect(normalizeRecoveryCode("ABCDE FGHJK")).toBe("ABCDEFGHJK");
  });

  it("does not mistake a 6-digit code or junk for a recovery code", () => {
    expect(looksLikeRecoveryCode("123456")).toBe(false);
    expect(looksLikeRecoveryCode("ABCDE-FGHJ0")).toBe(false); // 0 is not in the alphabet
    expect(looksLikeRecoveryCode("ABCDE-FGHJKL")).toBe(false);
  });

  it("each code works once", () => {
    const codes = generateRecoveryCodes();
    const stored = codes.map((c) => hash(normalizeRecoveryCode(c)));
    const after = consumeRecoveryCode(codes[3].toLowerCase(), stored, hash);
    expect(after).toHaveLength(7);
    expect(after).not.toContain(stored[3]);
    expect(consumeRecoveryCode(codes[3], after!, hash)).toBeNull();
    expect(consumeRecoveryCode(codes[0], after!, hash)).toHaveLength(6);
  });

  it("rejects an unknown code", () => {
    const stored = generateRecoveryCodes().map((c) => hash(normalizeRecoveryCode(c)));
    expect(consumeRecoveryCode("ZZZZZ-ZZZZZ", stored, hash)).toBeNull();
    expect(consumeRecoveryCode("ZZZZZ-ZZZZZ", [], hash)).toBeNull();
  });
});
