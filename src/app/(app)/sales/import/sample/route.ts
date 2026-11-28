import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";

/** A small example file that shows the columns the GroMo report import understands. No real data. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rows = [
    ["Application ID", "Customer Mobile", "Product Name", "Application Status", "Payout Amount", "Updated Date"],
    ["GRM10001", "98XXXXXX01", "HDFC Millennia Credit Card", "Approved", "Rs. 2,000", "12/11/2026"],
    ["GRM10002", "98XXXXXX02", "SBI SimplyCLICK Credit Card", "KYC Incomplete", "", "13/11/2026"],
    ["GRM10003", "98XXXXXX03", "Axis ACE Credit Card", "Rejected", "", "14/11/2026"],
  ];
  const csv = rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n");
  return new NextResponse("﻿" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="gromo-report-sample.csv"',
      "Cache-Control": "no-store",
    },
  });
}
