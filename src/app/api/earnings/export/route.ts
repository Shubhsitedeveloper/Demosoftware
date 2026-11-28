import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { canExport } from "@/lib/access";
import { payoutSheet, validMonth } from "@/lib/earnings";
import { monthKey } from "@/lib/format";
import { audit } from "@/lib/audit";

const csvCell = (v: string | number) => {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // block CSV formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canExport(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const month = validMonth(req.nextUrl.searchParams.get("month") ?? undefined, monthKey());
  const rows = await payoutSheet(month, null);
  const header = ["Agent", "Role", "Approvals", "GroMo earning", "Share %", "Agent payout", "Agency margin", "Paid", "Due"];
  const lines = [header, ...rows.map((r) => [r.name, r.role, r.approvals, r.gross, r.payoutShare, r.share, r.margin, r.paid, r.due])].map((l) => l.map(csvCell).join(","));
  await audit(user.id, "export.payouts", "payout", undefined, { month, rows: rows.length });
  return new NextResponse("﻿" + lines.join("\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="payouts-${month}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
