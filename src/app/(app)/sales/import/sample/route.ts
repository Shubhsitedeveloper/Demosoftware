import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";

/** A small example file that shows the columns the GroMo report import understands. No real data. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // Shaped like a real GroMo partner export: an application ID on every row, the customer's
  // mobile masked to the last 4 digits, the bank's own status words, rupee amounts and dates.
  // The numbers and IDs are made up.
  const rows = [
    ["Application ID", "Customer Mobile", "Product Name", "Application Status", "Payout Amount", "Updated Date"],
    ["GRM2611120451", "XXXXXX4521", "HDFC Bank Millennia Credit Card", "Card Dispatched", "₹2,100.00", "12-Nov-2026"],
    ["GRM2611120587", "XXXXXX7310", "SBI Card SimplyCLICK", "KYC Pending", "", "13-Nov-2026"],
    ["GRM2611130112", "XXXXXX0963", "Axis Bank ACE Credit Card", "Rejected - Low CIBIL", "", "14-Nov-2026"],
    ["GRM2611140904", "XXXXXX2286", "IDFC FIRST Millennia Credit Card", "Approved", "Rs. 1,500", "15-Nov-2026"],
    ["GRM2611150236", "XXXXXX5148", "AU Small Finance LIT Credit Card", "Application Submitted", "", "16-Nov-2026"],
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
