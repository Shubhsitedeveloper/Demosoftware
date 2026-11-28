import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { dialTarget } from "@/lib/dial";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" };

/**
 * Call / WhatsApp buttons link here. Opens the phone's dialer or WhatsApp for a lead
 * the user may contact. If contact is not allowed the user lands back on the lead with
 * the reason shown, never on a raw error page.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", req.url), { status: 303, headers: noStore });
  const { id } = await params;
  const via = req.nextUrl.searchParams.get("via") === "wa" ? "wa" : "tel";
  // Legacy: short pre-filled text in the query. New code should POST so the message never appears in a URL.
  const text = via === "wa" ? (req.nextUrl.searchParams.get("text") ?? "") : "";
  const res = await dialTarget(user, id, via, text);
  if (!res.ok) {
    if (res.reason === "not_found") return NextResponse.json({ error: res.error }, { status: 404, headers: noStore });
    const back = new URL(`/leads/${encodeURIComponent(id)}`, req.url);
    back.searchParams.set("blocked", res.reason);
    return NextResponse.redirect(back, { status: 303, headers: noStore });
  }
  return new NextResponse(null, { status: 302, headers: { Location: res.url, ...noStore } });
}

/**
 * Same checks, but the WhatsApp message travels in the request body, so it is never
 * part of a URL that could be stored in server logs or browser history.
 * Body: { via: "wa" | "tel", text?: string } → { url }.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  // Same-origin only: this endpoint returns a customer's number.
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.nextUrl.host && new URL(origin).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: noStore });
  }
  const { id } = await params;
  let body: { via?: unknown; text?: unknown } = {};
  try { body = await req.json(); } catch { /* empty body is fine */ }
  const via = body.via === "tel" ? "tel" : "wa";
  const text = typeof body.text === "string" ? body.text : "";
  const res = await dialTarget(user, id, via, text);
  if (!res.ok) return NextResponse.json({ error: res.error, reason: res.reason }, { status: res.status, headers: noStore });
  return NextResponse.json({ url: res.url }, { headers: noStore });
}
