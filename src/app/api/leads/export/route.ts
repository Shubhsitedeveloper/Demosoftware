import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { canExport } from "@/lib/access";
import { db } from "@/lib/db";
import { leadPhone } from "@/lib/leads";
import { audit } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";
import { buildLeadWhere } from "@/app/(app)/leads/_list/where";

export const dynamic = "force-dynamic";

function csvCell(v: unknown): string {
  let s = v == null ? "" : String(v);
  // Prevent CSV/formula injection in Excel
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canExport(user)) return NextResponse.json({ error: "Only an admin can export leads" }, { status: 403 });
  if (!rateLimit(`export:${user.id}`, 10, 10 * 60_000).ok) return NextResponse.json({ error: "Too many exports. Please try again later." }, { status: 429 });

  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const leads = await db.lead.findMany({
    where: buildLeadWhere(sp),
    orderBy: { createdAt: "desc" },
    take: 50_000,
    include: { assignedTo: { select: { name: true } } },
  });

  const header = ["Name", "Phone", "City", "Monthly income", "Employment", "CIBIL", "Age", "Existing cards", "Source", "Status", "Score", "Score label", "Agent", "Next follow-up", "Consent", "Created"];
  const lines = [header.join(",")];
  for (const l of leads) {
    let phone = "";
    try { phone = leadPhone(l); } catch { phone = `XXXXXX${l.phoneLast4}`; }
    lines.push(
      [l.name, phone, l.city, l.monthlyIncome, l.employment, l.cibil, l.age, l.existingCards, l.source, l.status, l.score, l.scoreLabel, l.assignedTo?.name, l.nextFollowUpAt?.toISOString(), l.consent ? "Yes" : "No", l.createdAt.toISOString()]
        .map(csvCell)
        .join(","),
    );
  }
  await audit(user.id, "lead.export", "lead", undefined, { count: leads.length, filters: sp });
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse("﻿" + lines.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
