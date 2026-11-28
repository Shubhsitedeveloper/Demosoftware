/**
 * Pure helpers that turn a session's user agent and IP into something an owner can recognise
 * ("Chrome on Android, near 49.36.12.x"). Used by "Signed-in devices" and by security alerts.
 * No Next.js imports, so they are unit tested.
 */

/** "Chrome on Windows", "Safari on iPhone"... or "Unknown device". */
export function deviceName(ua: string | null | undefined): string {
  if (!ua) return "Unknown device";
  const os = /Android/i.test(ua)
    ? "Android"
    : /iPhone|iPad|iPod/i.test(ua)
      ? "iPhone"
      : /Windows/i.test(ua)
        ? "Windows"
        : /Mac OS|Macintosh/i.test(ua)
          ? "Mac"
          : /CrOS/.test(ua)
            ? "Chromebook"
            : /Linux/i.test(ua)
              ? "Linux"
              : null;
  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? "Edge"
    : /SamsungBrowser\//.test(ua)
      ? "Samsung Internet"
      : /OPR\/|Opera/.test(ua)
        ? "Opera"
        : /Firefox\/|FxiOS\//.test(ua)
          ? "Firefox"
          : /Chrome\/|CriOS\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : null;
  if (!os && !browser) return "Unknown device";
  if (!os) return `${browser}`;
  if (!browser) return `A browser on ${os}`;
  return `${browser} on ${os}`;
}

export function isMobileAgent(ua: string | null | undefined): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua ?? "");
}

/**
 * An approximate IP: enough to tell "my office" from "somewhere else", without showing the
 * full address. IPv4 keeps the first three parts (49.36.12.x), IPv6 the first three groups.
 * Null when the app does not know the real IP (no trusted proxy in front of it).
 */
export function approxIp(ip: string | null | undefined): string | null {
  const v = (ip ?? "").trim();
  if (!v || v === "direct" || v === "unknown" || v === "system") return null;
  const v4 = v.replace(/^::ffff:/i, "");
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/.exec(v4);
  if (m) return `${m[1]}.${m[2]}.${m[3]}.x`;
  if (v.includes(":") && /^[0-9a-f:]+$/i.test(v)) {
    const groups = v.split(":").filter(Boolean).slice(0, 3);
    return groups.length ? `${groups.join(":")}::x` : null;
  }
  return null;
}

/** "Chrome on Android, near 49.36.12.x" (the IP part only when known). */
export function deviceLine(ua: string | null | undefined, ip: string | null | undefined): string {
  const where = approxIp(ip);
  return where ? `${deviceName(ua)}, near IP ${where}` : deviceName(ua);
}
