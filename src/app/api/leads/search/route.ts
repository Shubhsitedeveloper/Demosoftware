import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { leadScope } from "@/lib/access";
import { maskPhone } from "@/lib/phone";
import { LEAD_STATUS_LABEL, type LeadStatus } from "@/lib/constants";
import { buildLeadWhere } from "@/app/(app)/leads/_list/where";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store, private" };

/** Type-ahead for the search box: at most 6 leads the user may already see, numbers always masked. */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 60);
  if (q.length < 2) return NextResponse.json({ results: [] }, { headers: noStore });
  const leads = await db.lead.findMany({
    where: { AND: [await leadScope(user), buildLeadWhere({ q })] },
    select: { id: true, name: true, phoneLast4: true, city: true, status: true },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: 6,
  });
  return NextResponse.json(
    { results: leads.map((l) => ({ id: l.id, name: l.name, phone: maskPhone(l.phoneLast4), city: l.city, status: LEAD_STATUS_LABEL[l.status as LeadStatus] ?? l.status })) },
    { headers: noStore },
  );
}
