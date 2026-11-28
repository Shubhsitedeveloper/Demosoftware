import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { canAccessLead } from "@/lib/access";
import { db } from "@/lib/db";
import { leadPhone } from "@/lib/leads";
import { rateLimit } from "@/lib/rate-limit";
import { audit } from "@/lib/audit";

const noStore = { "Cache-Control": "no-store, private" };

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  const { id } = await params;
  if (!(await canAccessLead(user, id))) return NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });

  const rl = rateLimit(`dial:${user.id}`, 120, 60 * 60_000);
  if (!rl.ok) return NextResponse.json({ error: "Bahut zyada calls, thodi der baad try karein" }, { status: 429, headers: noStore });

  const lead = await db.lead.findUnique({ where: { id }, select: { id: true, phoneEnc: true, dnc: true } });
  if (!lead) return NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });
  if (lead.dnc) return NextResponse.json({ error: "Ye number Do-Not-Call list mein hai" }, { status: 403, headers: noStore });

  const via = req.nextUrl.searchParams.get("via") === "wa" ? "wa" : "tel";
  const text = (req.nextUrl.searchParams.get("text") ?? "").slice(0, 2000);
  const phone = leadPhone(lead);
  await audit(user.id, "lead.dial", "lead", id, { via });

  const target = via === "wa" ? `https://wa.me/91${phone}${text ? `?text=${encodeURIComponent(text)}` : ""}` : `tel:+91${phone}`;
  return new NextResponse(null, { status: 302, headers: { Location: target, ...noStore } });
}
