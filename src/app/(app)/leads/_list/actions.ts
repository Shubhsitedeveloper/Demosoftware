"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { moveOpenSales } from "@/lib/sales";
import { leadScope } from "@/lib/access";
import { audit } from "@/lib/audit";
import { LEAD_STATUS_LABEL, MANUAL_LEAD_STATUSES, isManualLeadStatus } from "@/lib/constants";
import { canAssignTo } from "./queries";
import { buildLeadWhere } from "./where";

/** Hard ceiling for one bulk action, including "all matching this filter". */
const BULK_MAX = 5000;

const ids = z.array(z.string().min(1).max(40)).min(1, "Select at least one lead").max(500);
const filter = z.object({
  q: z.string().max(60).optional(),
  status: z.string().max(40).optional(),
  score: z.string().max(10).optional(),
  agent: z.string().max(40).optional(),
  source: z.string().max(40).optional(),
});
export type BulkFilter = z.input<typeof filter>;

type Actor = Awaited<ReturnType<typeof actionUser>>;

/** Ids the user is really allowed to touch: explicit selection, or everything matching the filter. */
async function targetIds(user: Actor, leadIds: string[], all?: BulkFilter): Promise<string[]> {
  const scope = await leadScope(user);
  if (all) {
    const rows = await db.lead.findMany({
      where: { AND: [scope, buildLeadWhere(filter.parse(all))] },
      select: { id: true },
      orderBy: { id: "asc" },
      take: BULK_MAX + 1,
    });
    if (rows.length > BULK_MAX) throw new Error(`Too many leads match (over ${BULK_MAX.toLocaleString("en-IN")}). Narrow the filter first.`);
    return rows.map((r) => r.id);
  }
  const rows = await db.lead.findMany({ where: { AND: [{ id: { in: ids.parse(leadIds) } }, scope] }, select: { id: true } });
  return rows.map((r) => r.id);
}

export async function bulkAssign(leadIds: string[], agentId: string, all?: BulkFilter) {
  return run(async () => {
    const user = await actionUser(["ADMIN", "TEAM_LEADER"]);
    const target = z.string().min(1).max(40).parse(agentId);
    if (!(await canAssignTo(user, target))) throw new Error("You cannot assign leads to this agent");
    const allowed = await targetIds(user, leadIds, all);
    if (!allowed.length) throw new Error("No valid leads found");
    await db.$transaction(async (tx) => {
      await tx.lead.updateMany({ where: { id: { in: allowed } }, data: { assignedToId: target } });
      await tx.activity.createMany({
        data: allowed.map((leadId) => ({ leadId, userId: user.id, type: "ASSIGN", note: "Lead reassigned" })),
      });
      await moveOpenSales(allowed, target, tx);
    });
    await audit(user.id, "lead.bulk_assign", "lead", undefined, { count: allowed.length, to: target, allMatching: !!all });
    revalidatePath("/leads");
    return allowed.length;
  }, "Leads assigned");
}

export async function bulkStatus(leadIds: string[], status: string, all?: BulkFilter) {
  return run(async () => {
    const user = await actionUser(["ADMIN", "TEAM_LEADER"]);
    // Link Sent / Applied / Approved / Rejected are set by sales, never by hand.
    if (!isManualLeadStatus(status)) throw new Error("This status is set automatically from the sale");
    const st = status;
    const candidate = await targetIds(user, leadIds, all);
    // Leads that already have a sale keep the status their sale gives them.
    const rows = await db.lead.findMany({
      where: { id: { in: candidate }, status: { in: [...MANUAL_LEAD_STATUSES] } },
      select: { id: true },
    });
    const allowed = rows.map((r) => r.id);
    if (!allowed.length) throw new Error("None of the selected leads can be changed: their status comes from a sale");
    const label = LEAD_STATUS_LABEL[st] ?? st;
    await db.$transaction([
      db.lead.updateMany({ where: { id: { in: allowed } }, data: { status: st } }),
      db.activity.createMany({
        data: allowed.map((leadId) => ({ leadId, userId: user.id, type: "STATUS", note: `Status: ${label}` })),
      }),
    ]);
    await audit(user.id, "lead.bulk_status", "lead", undefined, { count: allowed.length, skipped: candidate.length - allowed.length, status: st, allMatching: !!all });
    revalidatePath("/leads");
    return allowed.length;
  }, "Status updated");
}
