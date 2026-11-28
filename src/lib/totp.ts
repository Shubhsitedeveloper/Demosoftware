/**
 * Time-based one-time passwords (RFC 6238, built on HOTP from RFC 4226) and
 * recovery codes, using node:crypto only. Pure: no database, no env.
 */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

export type TotpAlgorithm = "sha1" | "sha256" | "sha512";

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** Accepts lower case, spaces and "=" padding (as people copy them). Throws on other characters. */
export function base32Decode(input: string): Buffer {
  const s = input.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error("Invalid base32 character");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** HOTP (RFC 4226): HMAC of the 8-byte counter, dynamic truncation, `digits` decimal digits. */
export function hotp(secret: Uint8Array, counter: number, digits = TOTP_DIGITS, algorithm: TotpAlgorithm = "sha1"): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac(algorithm, secret).update(msg).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 10 ** digits).padStart(digits, "0");
}

export function timeStep(timeMs: number, stepSeconds = TOTP_STEP_SECONDS): number {
  return Math.floor(timeMs / 1000 / stepSeconds);
}

/** TOTP (RFC 6238) for a moment in time. */
export function totp(secret: Uint8Array, timeMs: number, opts: { digits?: number; algorithm?: TotpAlgorithm; stepSeconds?: number } = {}): string {
  return hotp(secret, timeStep(timeMs, opts.stepSeconds), opts.digits ?? TOTP_DIGITS, opts.algorithm ?? "sha1");
}

function sameString(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Checks a 6-digit code, allowing `window` steps of clock drift either way.
 * Returns the matched time step, or null. Pass `afterStep` (the last step that
 * was accepted) so a code cannot be used twice.
 */
export function verifyTotp(secret: Uint8Array, code: string, timeMs: number, opts: { window?: number; afterStep?: number | null } = {}): number | null {
  const clean = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return null;
  const now = timeStep(timeMs);
  const window = opts.window ?? 1;
  let match: number | null = null;
  // Check every step (no early return) so timing does not reveal which one matched.
  for (let s = now - window; s <= now + window; s++) {
    if (s < 0) continue;
    if (sameString(hotp(secret, s), clean) && (opts.afterStep == null || s > opts.afterStep) && match === null) match = s;
  }
  return match;
}

/** 160-bit secret, as RFC 4226 recommends. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** otpauth:// URI that authenticator apps accept (typed or pasted when there is no QR code). */
export function otpauthUri(issuer: string, account: string, secretBase32: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const params = new URLSearchParams({ secret: secretBase32, issuer, algorithm: "SHA1", digits: String(TOTP_DIGITS), period: String(TOTP_STEP_SECONDS) });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// Recovery codes: 10 characters from an alphabet without look-alikes (no 0/O, 1/I/L), about 50 bits each.
const RC_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const RECOVERY_CODE_COUNT = 8;

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => {
    let s = "";
    for (let i = 0; i < 10; i++) s += RC_ALPHABET[randomInt(RC_ALPHABET.length)];
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}

/** Upper case, no spaces or dashes: "abcde-fghjk" and "ABCDE FGHJK" are the same code. */
export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[\s-]/g, "");
}

export function looksLikeRecoveryCode(code: string): boolean {
  const n = normalizeRecoveryCode(code);
  return n.length === 10 && [...n].every((c) => RC_ALPHABET.includes(c));
}

/**
 * Finds a code among stored hashes. `hash` must be the same function used when the
 * codes were stored. Returns the remaining hashes (the used one removed) or null.
 */
export function consumeRecoveryCode(code: string, stored: string[], hash: (normalized: string) => string): string[] | null {
  if (!looksLikeRecoveryCode(code)) return null;
  const h = hash(normalizeRecoveryCode(code));
  let found = -1;
  stored.forEach((s, i) => {
    if (found < 0 && sameString(s, h)) found = i;
  });
  return found < 0 ? null : stored.filter((_, i) => i !== found);
}
