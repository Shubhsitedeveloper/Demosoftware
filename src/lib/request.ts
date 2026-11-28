import "server-only";
import { headers } from "next/headers";

export async function clientInfo(): Promise<{ ip: string; userAgent: string }> {
  const h = await headers();
  // Prefer the proxy-set x-real-ip; otherwise take the LAST x-forwarded-for hop (appended by our
  // own reverse proxy), since earlier entries can be spoofed by the client.
  const xff = h.get("x-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean);
  const ip = (h.get("x-real-ip") ?? xff?.[xff.length - 1] ?? "unknown").trim();
  return { ip, userAgent: (h.get("user-agent") ?? "").slice(0, 300) };
}
