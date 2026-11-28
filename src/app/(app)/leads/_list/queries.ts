import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { visibleUserIds } from "@/lib/access";

/** Users the current user may assign leads to. Agents: only themselves. */
export async function assignableUsers(user: CurrentUser) {
  if (user.role === "AGENT") return [{ id: user.id, name: user.name }];
  const ids = await visibleUserIds(user);
  return db.user.findMany({
    where: { active: true, role: { in: ["AGENT", "TEAM_LEADER"] }, ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export async function canAssignTo(user: CurrentUser, targetId: string) {
  const list = await assignableUsers(user);
  return list.some((u) => u.id === targetId);
}
