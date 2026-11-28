"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { leadScope } from "@/lib/access";
import { audit } from "@/lib/audit";
import { LEAD_STATUSES } from "@/lib/constants";
import { canAssignTo } from "./queries";

const ids = z.array(z.string().min(1).max(40)).min(1, "Select at least one lead").max(500);

async function scopedIds(user: Awaited<ReturnType<typeof actionUser>>, leadIds: string[]) {
  const scope = await leadScope(user);
  const rows = await db.lead.findMany({ where: { AND: [{ id: { in: leadIds } }, scope] }, select: { id: true } });
  return rows.map((r) => r.id);
}

export async function bulkAssign(leadIds: string[], agentId: string) {
  return run(async () => {
    const user = await actionUser(["ADMIN", "TEAM_LEADER"]);
    const list = ids.parse(leadIds);
    const target = z.string().min(1).parse(agentId);
    if (!(await canAssignTo(user, target))) throw new Error("You cannot assign leads to this agent");
    const allowed = await scopedIds(user, list);
    if (!allowed.length) throw new Error("No valid leads found");
    await db.lead.updateMany({ where: { id: { in: allowed } }, data: { assignedToId: target } });
    await db.activity.createMany({
      data: allowed.map((leadId) => ({ leadId, userId: user.id, type: "ASSIGN", note: "Lead reassigned" })),
    });
    await audit(user.id, "lead.bulk_assign", "lead", undefined, { count: allowed.length, to: target });
    revalidatePath("/leads");
    return allowed.length;
  }, "Leads assigned");
}

export async function bulkStatus(leadIds: string[], status: string) {
  return run(async () => {
    const user = await actionUser(["ADMIN", "TEAM_LEADER"]);
    const list = ids.parse(leadIds);
    const st = z.enum(LEAD_STATUSES).parse(status);
    const allowed = await scopedIds(user, list);
    if (!allowed.length) throw new Error("No valid leads found");
    await db.lead.updateMany({ where: { id: { in: allowed } }, data: { status: st } });
    await db.activity.createMany({
      data: allowed.map((leadId) => ({ leadId, userId: user.id, type: "STATUS", note: `Status: ${st}` })),
    });
    await audit(user.id, "lead.bulk_status", "lead", undefined, { count: allowed.length, status: st });
    revalidatePath("/leads");
    return allowed.length;
  }, "Status updated");
}
