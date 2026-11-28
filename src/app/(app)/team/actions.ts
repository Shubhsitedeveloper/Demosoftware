"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { moveOpenSales } from "@/lib/sales";
import { actionUser, currentSessionHash, hashPassword, passwordProblem } from "@/lib/auth";
import { run } from "@/lib/action";
import { audit } from "@/lib/audit";
import { clearTwoStep, confirmIdentity } from "@/lib/two-step";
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

/** The signed-in admin's own password (and code, with two-step) for "Confirm it's you". */
export type Reauth = { password: string; code?: string };

const reauthSchema = z.object({ password: z.string().max(200), code: z.string().trim().max(20).optional() });

function readReauth(form: FormData): Reauth {
  return reauthSchema.parse({ password: String(form.get("authPassword") ?? ""), code: String(form.get("authCode") ?? "") || undefined });
}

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
      // The admin knows this password, so the user must choose their own on first sign-in.
      data: { ...data, leaderId, passwordHash: await hashPassword(password), mustChangePassword: true },
    });
    await audit(me.id, "user.create", "user", u.id, { name: u.name, email: u.email, role: u.role });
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
    // The email is what they sign in with: changing it needs the admin to confirm it's them.
    const emailChanged = existing.email !== data.email;
    if (emailChanged) await confirmIdentity(me.id, readReauth(form));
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
    await audit(me.id, "user.update", "user", id, { name: existing.name, ...changed });
    if (existing.role !== data.role) await audit(me.id, "user.role_change", "user", id, { name: existing.name, from: existing.role, to: data.role });
    if (existing.payoutShare !== data.payoutShare) await audit(me.id, "user.share_change", "user", id, { name: existing.name, from: existing.payoutShare, to: data.payoutShare });
    if (emailChanged) await audit(me.id, "user.email_change", "user", id, { name: existing.name, from: existing.email, to: data.email });
    // A role or sign-in email change must take effect at once: sign the user out everywhere
    // (except this browser when admins change their own email).
    if (existing.role !== data.role || emailChanged) {
      await db.session.deleteMany({ where: { userId: id, ...(id === me.id ? { NOT: { tokenHash: await currentSessionHash() } } : {}) } });
      await db.loginChallenge.deleteMany({ where: { userId: id } });
    }
    revalidatePath("/team");
  }, "User updated");
}

const OPEN_STATUSES = ["NEW", "CALLED", "INTERESTED", "LINK_SENT", "APPLIED"];

/**
 * Deactivate / reactivate a user. When deactivating, their open leads must go
 * somewhere: another active agent (`reassignTo` = user id) or the unassigned pool ("POOL").
 */
export async function setActiveAction(id: string, active: boolean, reassignTo?: string | null) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    if (id === me.id && !active) throw new Error("You can't deactivate your own account");
    const u = await db.user.findUnique({ where: { id } });
    if (!u) throw new Error("User not found");
    if (active) {
      await db.user.update({ where: { id }, data: { active: true } });
      await audit(me.id, "user.reactivate", "user", id, { name: u.name, email: u.email });
      revalidatePath("/team");
      return;
    }
    if (u.role === "ADMIN") {
      const admins = await db.user.count({ where: { role: "ADMIN", active: true } });
      if (admins <= 1) throw new Error("You can't deactivate the last admin");
    }
    const openWhere = { assignedToId: id, status: { in: OPEN_STATUSES } };
    const open = await db.lead.count({ where: openWhere });
    let toId: string | null = null;
    let toName = "the unassigned pool";
    if (open > 0) {
      if (!reassignTo) throw new Error(`Choose who gets this user's ${open} open ${open === 1 ? "lead" : "leads"}`);
      if (reassignTo !== "POOL") {
        const to = await db.user.findFirst({ where: { id: reassignTo, active: true, NOT: { id } }, select: { id: true, name: true } });
        if (!to) throw new Error("Select an active team member to receive the leads");
        toId = to.id;
        toName = to.name;
      }
    }
    const moved = await db.$transaction(async (tx) => {
      const ids = open > 0 ? (await tx.lead.findMany({ where: openWhere, select: { id: true } })).map((l) => l.id) : [];
      const res = ids.length ? await tx.lead.updateMany({ where: { id: { in: ids } }, data: { assignedToId: toId } }) : { count: 0 };
      // Applications still in progress go with the leads, so someone can finish them and be paid.
      await moveOpenSales(ids, toId, tx);
      await tx.user.update({ where: { id }, data: { active: false } });
      await tx.session.deleteMany({ where: { userId: id } });
      // A deactivated team leader no longer leads anyone.
      if (u.role === "TEAM_LEADER") await tx.user.updateMany({ where: { leaderId: id }, data: { leaderId: null } });
      return res.count;
    });
    await audit(me.id, "user.deactivate", "user", id, { name: u.name, email: u.email, leadsMoved: moved, movedTo: toName });
    revalidatePath("/team");
    revalidatePath("/leads");
  }, active ? "User reactivated" : "User deactivated");
}

/**
 * A temporary password for a colleague. Not for your own account (that needs your current
 * password, on /change-password), and only after you confirm it's you.
 */
export async function resetPasswordAction(id: string, password: string, auth: Reauth) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    if (id === me.id) throw new Error("To change your own password, use Change password in Settings. It asks for your current password.");
    const problem = passwordProblem(password);
    if (problem) throw new Error(problem);
    const u = await db.user.findUnique({ where: { id } });
    if (!u) throw new Error("User not found");
    await confirmIdentity(me.id, reauthSchema.parse(auth));
    await db.$transaction([
      // A temporary password: the user must replace it when they next sign in.
      db.user.update({ where: { id }, data: { passwordHash: await hashPassword(password), mustChangePassword: true } }),
      db.session.deleteMany({ where: { userId: id } }),
      db.loginChallenge.deleteMany({ where: { userId: id } }),
    ]);
    await audit(me.id, "user.password_reset", "user", id, { name: u.name, email: u.email });
    revalidatePath("/team");
  }, "Password reset. The user is signed out on all devices.");
}

export async function resetTwoStepAction(id: string, auth: Reauth) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    if (id === me.id) throw new Error("Turn off your own two-step sign-in from Settings");
    const u = await db.user.findUnique({ where: { id }, select: { name: true, email: true, totpEnabledAt: true } });
    if (!u) throw new Error("User not found");
    if (!u.totpEnabledAt) throw new Error("Two-step sign-in is already off for this user");
    await confirmIdentity(me.id, reauthSchema.parse(auth));
    await clearTwoStep(id, { signOut: true });
    await audit(me.id, "user.two_step_off", "user", id, { name: u.name, email: u.email });
    revalidatePath("/team");
  }, "Two-step sign-in turned off. The user is signed out on all devices.");
}

const targetSchema = z.object({
  callsPerDay: z.coerce.number().int().min(0).max(1000),
  sales: z.coerce.number().int().min(0).max(10000),
  earning: z.coerce.number().int().min(0).max(100000000),
});

export async function updateTargetAction(userId: string, form: FormData) {
  return run(async () => {
    const me = await actionUser(["ADMIN", "TEAM_LEADER"]);
    const target = await db.user.findUnique({ where: { id: userId }, select: { leaderId: true, name: true } });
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
    await audit(me.id, "target.update", "user", userId, { name: target.name, month, ...data });
    revalidatePath("/team");
  }, "Target saved");
}
