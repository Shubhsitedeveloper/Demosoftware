import "server-only";
import { headers } from "next/headers";

/**
 * Client IP. Forwarded headers are only believed when the app runs behind a
 * proxy we control (Vercel sets them itself, or TRUST_PROXY="true" for your own
 * reverse proxy). Otherwise a client could spoof them, so we return "direct".
 */
export async function clientInfo(): Promise<{ ip: string; userAgent: string }> {
  const h = await headers();
  const trusted = process.env.VERCEL === "1" || process.env.TRUST_PROXY === "true";
  let ip = "direct";
  if (trusted) {
    const xff = h.get("x-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean);
    ip = (h.get("x-real-ip") ?? xff?.[xff.length - 1] ?? "direct").trim().slice(0, 64);
  }
  return { ip, userAgent: (h.get("user-agent") ?? "").slice(0, 300) };
}
