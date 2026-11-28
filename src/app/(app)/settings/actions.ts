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
  name: z.string().trim().min(2, "Naam kam se kam 2 akshar ka ho").max(80),
  phone: z.string().trim().max(20).optional(),
});

export async function updateProfileAction(form: FormData) {
  return run(async () => {
    const me = await actionUser();
    const data = profileSchema.parse(Object.fromEntries(form));
    await db.user.update({ where: { id: me.id }, data: { name: data.name, phone: data.phone || null } });
    await audit(me.id, "user.update", "user", me.id, { self: true, name: data.name });
    revalidatePath("/settings");
  }, "Profile save ho gaya");
}

export async function changePasswordAction(form: FormData) {
  return run(async () => {
    const me = await actionUser();
    const rl = rateLimit(`pwchange:${me.id}`, 5, 15 * 60_000);
    if (!rl.ok) throw new Error("Bahut zyada koshish, thodi der baad try karein");
    const current = String(form.get("current") ?? "");
    const next = String(form.get("next") ?? "");
    const confirm = String(form.get("confirm") ?? "");
    const user = await db.user.findUnique({ where: { id: me.id } });
    if (!user || !(await bcrypt.compare(current, user.passwordHash))) throw new Error("Purana password galat hai");
    if (next !== confirm) throw new Error("Naya password aur confirm password match nahi kar rahe");
    if (next === current) throw new Error("Naya password purane se alag hona chahiye");
    const problem = passwordProblem(next);
    if (problem) throw new Error(problem);
    const keep = await currentTokenHash();
    await db.$transaction([
      db.user.update({ where: { id: me.id }, data: { passwordHash: await hashPassword(next) } }),
      db.session.deleteMany({ where: { userId: me.id, NOT: { tokenHash: keep } } }),
    ]);
    await audit(me.id, "user.password_change", "user", me.id);
    revalidatePath("/settings");
  }, "Password badal gaya. Baaki devices se logout ho gaye.");
}

export async function logoutOtherSessionsAction() {
  return run(async () => {
    const me = await actionUser();
    const keep = await currentTokenHash();
    const res = await db.session.deleteMany({ where: { userId: me.id, NOT: { tokenHash: keep } } });
    await audit(me.id, "user.sessions_revoke", "user", me.id, { count: res.count });
    revalidatePath("/settings");
    return res.count;
  }, "Baaki devices se logout ho gaye");
}

const agencySchema = z.object({
  agencyName: z.string().trim().min(2, "Agency ka naam daalein").max(60),
  defaultShare: z.coerce.number().int().min(0).max(100),
  aiLanguage: z.enum(["Hinglish", "English", "Hindi"]),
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
  }, "Settings save ho gayi");
}

const templateSchema = z.object({
  name: z.string().trim().min(2, "Template ka naam daalein").max(60),
  body: z.string().trim().min(10, "Message thoda lamba likhein").max(1500, "Message 1500 characters se chhota rakhein"),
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
  }, "Template save ho gaya");
}

export async function deleteTemplateAction(id: string) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    const t = await db.template.delete({ where: { id } });
    await audit(me.id, "template.delete", "template", id, { name: t.name });
    revalidatePath("/settings");
  }, "Template delete ho gaya");
}

const purgeSchema = z.object({
  days: z.coerce.number().int().min(30, "Kam se kam 30 din purane leads hi delete honge").max(3650),
  confirm: z.literal("DELETE", { message: "Confirm karne ke liye DELETE likhein" }),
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
  }, "Purane leads delete ho gaye");
}
