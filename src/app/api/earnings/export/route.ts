import { NextResponse, type NextRequest } from "next/server";
import { exportGate } from "@/lib/export-gate";
import { payoutSheet, validMonth } from "@/lib/earnings";
import { monthKey } from "@/lib/format";
import { audit } from "@/lib/audit";
import { csvCell } from "@/lib/csv";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  // Every agent's name, share and dues: the same step-up and quota as the leads export.
  const gate = await exportGate(req, "Only an admin can export payouts");
  if ("response" in gate) return gate.response;
  const { user } = gate;
  const month = validMonth(req.nextUrl.searchParams.get("month") ?? undefined, monthKey());
  const rows = await payoutSheet(month, null);
  const header = ["Agent", "Role", "Approvals", "GroMo earning", "Share %", "Agent payout", "Agency margin", "Paid", "Due", "Overpaid", "Balance from earlier months"];
  const lines = [header, ...rows.map((r) => [r.name, r.role, r.approvals, r.gross, r.payoutShare, r.share, r.margin, r.paid, r.due, r.overpaid, r.carried])].map((l) => l.map(csvCell).join(","));
  await audit(user.id, "export.payouts", "payout", undefined, { month, rows: rows.length });
  return new NextResponse("﻿" + lines.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="payouts-${month}.csv"`,
      "Cache-Control": "no-store, private",
    },
  });
}
