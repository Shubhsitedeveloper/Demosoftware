"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "@/lib/db";
import { actionUser, hashPassword, passwordProblem, SESSION_COOKIE } from "@/lib/auth";
import { run } from "@/lib/action";
import { audit } from "@/lib/audit";
import { sha256 } from "@/lib/crypto";
import { setSetting } from "@/lib/settings";
import { rateLimit } from "@/lib/rate-limit";

async function currentTokenHash() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? sha256(token) : "";
}

const profileSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  phone: z.string().trim().max(20).optional(),
});

export async function updateProfileAction(form: FormData) {
  return run(async () => {
    const me = await actionUser();
    const data = profileSchema.parse(Object.fromEntries(form));
    await db.user.update({ where: { id: me.id }, data: { name: data.name, phone: data.phone || null } });
    await audit(me.id, "user.update", "user", me.id, { self: true, name: data.name });
    revalidatePath("/settings");
  }, "Profile saved");
}

export async function changePasswordAction(form: FormData) {
  return run(async () => {
    const me = await actionUser();
    const rl = rateLimit(`pwchange:${me.id}`, 5, 15 * 60_000);
    if (!rl.ok) throw new Error("Too many attempts. Try again in a few minutes.");
    const current = String(form.get("current") ?? "");
    const next = String(form.get("next") ?? "");
    const confirm = String(form.get("confirm") ?? "");
    const user = await db.user.findUnique({ where: { id: me.id } });
    if (!user || !(await bcrypt.compare(current, user.passwordHash))) throw new Error("Current password is incorrect");
    if (next !== confirm) throw new Error("The new password and its confirmation do not match");
    if (next === current) throw new Error("The new password must be different from the current one");
    const problem = passwordProblem(next);
    if (problem) throw new Error(problem);
    const keep = await currentTokenHash();
    await db.$transaction([
      db.user.update({ where: { id: me.id }, data: { passwordHash: await hashPassword(next) } }),
      db.session.deleteMany({ where: { userId: me.id, NOT: { tokenHash: keep } } }),
    ]);
    await audit(me.id, "user.password_change", "user", me.id);
    revalidatePath("/settings");
  }, "Password changed. You are signed out on other devices.");
}

export async function logoutOtherSessionsAction() {
  return run(async () => {
    const me = await actionUser();
    const keep = await currentTokenHash();
    const res = await db.session.deleteMany({ where: { userId: me.id, NOT: { tokenHash: keep } } });
    await audit(me.id, "user.sessions_revoke", "user", me.id, { count: res.count });
    revalidatePath("/settings");
    return res.count;
  }, "Signed out on other devices");
}

const agencySchema = z.object({
  agencyName: z.string().trim().min(2, "Enter the agency name").max(60),
  defaultShare: z.coerce.number().int().min(0).max(100),
  aiLanguage: z.enum(["English", "Hinglish", "Hindi"]),
});

export async function updateAgencyAction(form: FormData) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    const d = agencySchema.parse(Object.fromEntries(form));
    await setSetting("agencyName", d.agencyName);
    await setSetting("defaultShare", String(d.defaultShare));
    await setSetting("aiLanguage", d.aiLanguage);
    await audit(me.id, "settings.update", "setting", undefined, d);
    revalidatePath("/", "layout");
  }, "Settings saved");
}

const templateSchema = z.object({
  name: z.string().trim().min(2, "Enter a template name").max(60),
  body: z.string().trim().min(10, "Message must be at least 10 characters").max(1500, "Message must be under 1500 characters"),
});

export async function saveTemplateAction(id: string | null, form: FormData) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    const d = templateSchema.parse(Object.fromEntries(form));
    const t = id
      ? await db.template.update({ where: { id }, data: d })
      : await db.template.create({ data: d });
    await audit(me.id, id ? "template.update" : "template.create", "template", t.id, { name: d.name });
    revalidatePath("/settings");
  }, "Template saved");
}

export async function deleteTemplateAction(id: string) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    const t = await db.template.delete({ where: { id } });
    await audit(me.id, "template.delete", "template", id, { name: t.name });
    revalidatePath("/settings");
  }, "Template deleted");
}

const purgeSchema = z.object({
  days: z.coerce.number().int().min(30, "Only leads at least 30 days old can be deleted").max(3650),
  confirm: z.literal("DELETE", { message: "Type DELETE to confirm" }),
});

export async function purgeLeadsAction(form: FormData) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    const d = purgeSchema.parse(Object.fromEntries(form));
    const cutoff = new Date(Date.now() - d.days * 86400000);
    const where = {
      status: { in: ["NOT_INTERESTED", "REJECTED"] },
      updatedAt: { lt: cutoff },
      sales: { none: { status: "APPROVED" } },
    };
    const res = await db.lead.deleteMany({ where });
    await audit(me.id, "lead.purge", "lead", undefined, { count: res.count, olderThanDays: d.days });
    revalidatePath("/settings");
    return res.count;
  }, "Old leads deleted");
}
