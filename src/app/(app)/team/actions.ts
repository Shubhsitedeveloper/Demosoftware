"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { actionUser, hashPassword, passwordProblem } from "@/lib/auth";
import { run } from "@/lib/action";
import { audit } from "@/lib/audit";
import { ROLES } from "@/lib/constants";
import { monthKey } from "@/lib/format";

const userSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(200),
  role: z.enum(ROLES),
  leaderId: z.string().optional().nullable(),
  payoutShare: z.coerce.number().int().min(0, "Share must be between 0 and 100").max(100, "Share must be between 0 and 100"),
  gromoId: z.string().trim().max(40).optional().nullable(),
  phone: z.string().trim().max(20).optional().nullable(),
});

function clean(v: FormDataEntryValue | null) {
  const s = typeof v === "string" ? v.trim() : "";
  return s === "" ? null : s;
}

function readUser(form: FormData) {
  return userSchema.parse({
    name: form.get("name"),
    email: form.get("email"),
    role: form.get("role"),
    leaderId: clean(form.get("leaderId")),
    payoutShare: form.get("payoutShare") ?? 70,
    gromoId: clean(form.get("gromoId")),
    phone: clean(form.get("phone")),
  });
}

async function validLeader(leaderId: string | null | undefined, role: string) {
  if (!leaderId || role !== "AGENT") return null;
  const l = await db.user.findUnique({ where: { id: leaderId }, select: { role: true, active: true } });
  if (!l || l.role !== "TEAM_LEADER") throw new Error("Select a valid team leader");
  return leaderId;
}

export async function createUserAction(form: FormData) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    const data = readUser(form);
    const password = String(form.get("password") ?? "");
    const problem = passwordProblem(password);
    if (problem) throw new Error(problem);
    if (await db.user.findUnique({ where: { email: data.email } })) throw new Error("A user with this email already exists");
    const leaderId = await validLeader(data.leaderId, data.role);
    const u = await db.user.create({
      data: { ...data, leaderId, passwordHash: await hashPassword(password) },
    });
    await audit(me.id, "user.create", "user", u.id, { email: u.email, role: u.role });
    revalidatePath("/team");
    return { id: u.id };
  }, "User created");
}

export async function updateUserAction(id: string, form: FormData) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    const data = readUser(form);
    const existing = await db.user.findUnique({ where: { id } });
    if (!existing) throw new Error("User not found");
    const clash = await db.user.findUnique({ where: { email: data.email } });
    if (clash && clash.id !== id) throw new Error("This email belongs to another user");
    if (existing.role === "ADMIN" && data.role !== "ADMIN") {
      const admins = await db.user.count({ where: { role: "ADMIN", active: true } });
      if (admins <= 1) throw new Error("You can't change the role of the last admin");
    }
    if (id === me.id && data.role !== "ADMIN") throw new Error("You can't remove your own admin role");
    const leaderId = await validLeader(data.leaderId, data.role);
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { ...data, leaderId } });
      // If no longer a team leader, detach members
      if (existing.role === "TEAM_LEADER" && data.role !== "TEAM_LEADER") {
        await tx.user.updateMany({ where: { leaderId: id }, data: { leaderId: null } });
      }
    });
    const changed = Object.fromEntries(
      Object.entries(data).filter(([k, v]) => (existing as Record<string, unknown>)[k] !== v),
    );
    await audit(me.id, "user.update", "user", id, changed);
    revalidatePath("/team");
  }, "User updated");
}

export async function setActiveAction(id: string, active: boolean) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    if (id === me.id && !active) throw new Error("You can't deactivate your own account");
    const u = await db.user.findUnique({ where: { id } });
    if (!u) throw new Error("User not found");
    if (!active && u.role === "ADMIN") {
      const admins = await db.user.count({ where: { role: "ADMIN", active: true } });
      if (admins <= 1) throw new Error("You can't deactivate the last admin");
    }
    await db.$transaction([
      db.user.update({ where: { id }, data: { active } }),
      ...(active ? [] : [db.session.deleteMany({ where: { userId: id } })]),
    ]);
    await audit(me.id, active ? "user.reactivate" : "user.deactivate", "user", id, { email: u.email });
    revalidatePath("/team");
  }, active ? "User reactivated" : "User deactivated");
}

export async function resetPasswordAction(id: string, password: string) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    const problem = passwordProblem(password);
    if (problem) throw new Error(problem);
    const u = await db.user.findUnique({ where: { id } });
    if (!u) throw new Error("User not found");
    await db.$transaction([
      db.user.update({ where: { id }, data: { passwordHash: await hashPassword(password), failedLogins: 0, lockedUntil: null } }),
      db.session.deleteMany({ where: { userId: id } }),
    ]);
    await audit(me.id, "user.password_reset", "user", id, { email: u.email });
    revalidatePath("/team");
  }, "Password reset. The user is signed out on all devices.");
}

export async function unlockAction(id: string) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    await db.user.update({ where: { id }, data: { failedLogins: 0, lockedUntil: null } });
    await audit(me.id, "user.unlock", "user", id);
    revalidatePath("/team");
  }, "Account unlocked");
}

const targetSchema = z.object({
  callsPerDay: z.coerce.number().int().min(0).max(1000),
  sales: z.coerce.number().int().min(0).max(10000),
  earning: z.coerce.number().int().min(0).max(100000000),
});

export async function updateTargetAction(userId: string, form: FormData) {
  return run(async () => {
    const me = await actionUser(["ADMIN", "TEAM_LEADER"]);
    const target = await db.user.findUnique({ where: { id: userId }, select: { leaderId: true } });
    if (!target) throw new Error("User not found");
    if (me.role === "TEAM_LEADER" && target.leaderId !== me.id) {
      throw new Error("You can only change targets for your own team");
    }
    const data = targetSchema.parse(Object.fromEntries(form));
    const month = monthKey();
    await db.target.upsert({
      where: { userId_month: { userId, month } },
      create: { userId, month, ...data },
      update: data,
    });
    await audit(me.id, "target.update", "target", userId, { month, ...data });
    revalidatePath("/team");
  }, "Target saved");
}
