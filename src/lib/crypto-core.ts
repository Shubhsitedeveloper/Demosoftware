
import { createCipheriv, createDecipheriv, createHmac, randomBytes, createHash } from "node:crypto";

function key(name: "ENCRYPTION_KEY" | "HASH_KEY"): Buffer {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. See .env.example`);
  const buf = Buffer.from(v, "base64");
  if (buf.length !== 32) throw new Error(`${name} must be 32 bytes (base64)`);
  return buf;
}

/** AES-256-GCM. Output: base64(iv|tag|ciphertext) */
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key("ENCRYPTION_KEY"), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64");
}

export function decrypt(payload: string): string {
  const buf = Buffer.from(payload, "base64");
  const d = createDecipheriv("aes-256-gcm", key("ENCRYPTION_KEY"), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
}

/** Keyed hash for lookups (duplicate detection) without storing plain numbers. */
export function blindIndex(value: string): string {
  return createHmac("sha256", key("HASH_KEY")).update(value).digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
