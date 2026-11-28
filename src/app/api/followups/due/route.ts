import { NextResponse } from "next/server";
import { getPassiveUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { CLOSED_LEAD_STATUSES } from "@/lib/constants";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store, private" };

/**
 * Polled by the app shell while the app is open. Returns only the signed-in
 * user's own follow-ups: how many are due, the most recently due one (first
 * name only, no number) and when the next one falls due.
 */
export async function GET() {
  const user = await getPassiveUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  const now = new Date();
  const open = { assignedToId: user.id, dnc: false, status: { notIn: [...CLOSED_LEAD_STATUSES] as string[] } };
  const [due, latest, next] = await Promise.all([
    db.lead.count({ where: { ...open, nextFollowUpAt: { lte: now } } }),
    db.lead.findFirst({ where: { ...open, nextFollowUpAt: { lte: now } }, orderBy: [{ nextFollowUpAt: "desc" }, { id: "asc" }], select: { id: true, name: true, nextFollowUpAt: true } }),
    db.lead.findFirst({ where: { ...open, nextFollowUpAt: { gt: now } }, orderBy: [{ nextFollowUpAt: "asc" }, { id: "asc" }], select: { nextFollowUpAt: true } }),
  ]);
  return NextResponse.json(
    {
      due,
      latest: latest ? { id: latest.id, name: latest.name.trim().split(/\s+/)[0].slice(0, 30), at: latest.nextFollowUpAt!.toISOString() } : null,
      nextAt: next?.nextFollowUpAt?.toISOString() ?? null,
    },
    { headers: noStore },
  );
}
