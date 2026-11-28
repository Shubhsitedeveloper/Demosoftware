import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { leadScope, saleScope } from "@/lib/access";
import { normRef } from "@/lib/gromo-report";
import type { Prisma } from "@prisma/client";
import { maskPhone } from "@/lib/phone";
import { LEAD_STATUS_LABEL, type LeadStatus } from "@/lib/constants";
import { buildLeadWhere } from "@/app/(app)/leads/_list/where";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store, private" };

/**
 * Type-ahead for the search box: at most 6 leads the user may already see, numbers
 * always masked. Also finds a lead by the GroMo reference of one of its sales, but
 * only a sale the user may see (an agent never finds another agent's reference).
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 60);
  if (q.length < 2) return NextResponse.json({ results: [] }, { headers: noStore });
  const [scope, sales] = await Promise.all([leadScope(user), saleScope(user)]);
  const ref = normRef(q);
  // References are stored upper case without spaces; older ones are matched in any spelling.
  const refSale: Prisma.SaleWhereInput | null = (/[a-z]/i.test(ref) ? ref.length >= 3 : ref.length >= 6) && /^[\w\-./#]+$/.test(ref) ? { AND: [{ reference: { contains: ref, mode: "insensitive" } }, sales] } : null;
  const leads = await db.lead.findMany({
    where: { AND: [scope, refSale ? { OR: [buildLeadWhere({ q }), { sales: { some: refSale } }] } : buildLeadWhere({ q })] },
    select: {
      id: true, name: true, phoneLast4: true, city: true, status: true,
      ...(refSale ? { sales: { where: refSale, select: { reference: true }, take: 1 } } : {}),
    },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: 6,
  });
  return NextResponse.json(
    {
      results: leads.map((l) => ({
        id: l.id,
        name: l.name,
        phone: maskPhone(l.phoneLast4),
        city: l.city,
        status: LEAD_STATUS_LABEL[l.status as LeadStatus] ?? l.status,
        reference: ("sales" in l ? (l.sales as { reference: string | null }[])[0]?.reference : null) ?? null,
      })),
    },
    { headers: noStore },
  );
}
