"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import { db } from "@/lib/db";
import { actionUser, changeOwnPassword, currentSessionHash, PasswordError, requireRecentAuth, secureCookie } from "@/lib/auth";
import { run } from "@/lib/action";
import { audit } from "@/lib/audit";
import { setSetting } from "@/lib/settings";
import { normalizePhone } from "@/lib/phone";
import { phoneHash } from "@/lib/leads";
import { beginSetup, confirmIdentity, confirmSetup, disableTwoStep, postponeTwoStep, regenerateRecoveryCodes } from "@/lib/two-step";
import { deviceName } from "@/lib/device";
import { indiaDay, TWO_STEP_BANNER_COOKIE, twoStepBannerState } from "@/lib/session-core";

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
    const input = { current: String(form.get("current") ?? ""), next: String(form.get("next") ?? ""), confirm: String(form.get("confirm") ?? "") };
    try {
      await changeOwnPassword(me.id, input);
    } catch (e) {
      if (e instanceof PasswordError && e.audit) await audit(me.id, "user.password_change_failed", "user", me.id);
      throw e;
    }
    await audit(me.id, "user.password_change", "user", me.id);
    revalidatePath("/settings");
  }, "Password changed. You are signed out on other devices.");
}

export async function logoutOtherSessionsAction() {
  return run(async () => {
    const me = await actionUser();
    const keep = await currentSessionHash();
    const res = await db.session.deleteMany({ where: { userId: me.id, NOT: { tokenHash: keep } } });
    await audit(me.id, "user.sessions_revoke", "user", me.id, { count: res.count });
    revalidatePath("/settings");
    return res.count;
  }, "Signed out on other devices");
}

const codeSchema = z.string().trim().min(6, "Enter the 6-digit code").max(20);

/**
 * Two-step sign-in is for admins, whose accounts can see full numbers and export data (required
 * after a grace period). These two actions keep working once that period is over.
 */
export async function startTwoStepSetupAction(input: { password: string }) {
  return run(async () => {
    const me = await actionUser(["ADMIN"], { allowTwoStepDue: true });
    const password = z.string().min(1, "Enter your password to turn on two-step sign-in").max(200).parse(input?.password ?? "");
    return beginSetup(me.id, password);
  });
}

/**
 * "Remind me tomorrow" on the required setup page (src/lib/two-step.ts, postponeTwoStep): the
 * password again, at most 3 times, written to the audit log and shown to every admin as an alert.
 */
export async function postponeTwoStepAction(input: { password: string }) {
  return run(async () => {
    const me = await actionUser(["ADMIN"], { allowTwoStepDue: true });
    const password = z.string().max(200).parse(input?.password ?? "");
    const res = await postponeTwoStep(me.id, password);
    await audit(me.id, "user.two_step_postpone", "user", me.id, { until: res.until.toISOString(), left: res.left, alert: true });
    revalidatePath("/", "layout");
    return { left: res.left };
  });
}

/** "Remind me tomorrow" on the two-step banner: hidden on this device until midnight (not in the last 2 days). */
export async function hideTwoStepBannerAction() {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    const now = Date.now();
    if (!twoStepBannerState(me.twoStepDueAt, "/dashboard", null, now).canHide) throw new Error("This reminder stays until two-step sign-in is on: the deadline is close.");
    const day = indiaDay(now);
    const midnightIst = new Date(`${day}T00:00:00+05:30`).getTime() + 86_400_000;
    const secure = secureCookie();
    (await cookies()).set(TWO_STEP_BANNER_COOKIE, day, { httpOnly: true, secure, sameSite: "lax", path: "/", expires: new Date(midnightIst) });
    revalidatePath("/", "layout");
  });
}

/** Signs one of your other devices out ("Signed-in devices" in Settings). */
export async function signOutDeviceAction(sessionId: string) {
  return run(async () => {
    const me = await actionUser();
    const id = z.string().min(1).max(64).parse(sessionId);
    const keep = await currentSessionHash();
    const s = await db.session.findFirst({ where: { id, userId: me.id }, select: { tokenHash: true, userAgent: true } });
    if (!s) throw new Error("That device is already signed out");
    if (s.tokenHash === keep) throw new Error("This is the device you are using. Use Sign out in the menu instead.");
    const res = await db.session.deleteMany({ where: { id, userId: me.id, NOT: { tokenHash: keep } } });
    if (res.count) await audit(me.id, "user.session_revoke", "user", me.id, { device: deviceName(s.userAgent) });
    revalidatePath("/settings");
  }, "Device signed out");
}

const setupSchema = z.object({ password: z.string().min(1, "Enter your password to turn on two-step sign-in").max(200), code: codeSchema });

/** Needs the account password as well as the code, so a stolen session cannot enrol its own phone. */
export async function confirmTwoStepAction(input: { password: string; code: string }) {
  return run(async () => {
    const me = await actionUser(["ADMIN"], { allowTwoStepDue: true });
    const d = setupSchema.parse(input);
    const codes = await confirmSetup(me.id, d.password, d.code);
    // alert: shown to the other admins (an account they share the agency with changed how it signs in).
    await audit(me.id, "user.two_step_on", "user", me.id, { otherSessionsSignedOut: true, alert: true });
    revalidatePath("/settings");
    return codes;
  }, "Two-step sign-in is on. You are signed out on other devices.");
}

export async function newRecoveryCodesAction(code: string) {
  return run(async () => {
    const me = await actionUser();
    const codes = await regenerateRecoveryCodes(me.id, codeSchema.parse(code));
    await audit(me.id, "user.recovery_codes_new", "user", me.id);
    revalidatePath("/settings");
    return codes;
  }, "New recovery codes made. The old ones no longer work.");
}

export async function disableTwoStepAction(form: FormData) {
  return run(async () => {
    const me = await actionUser();
    const d = z.object({ password: z.string().min(1, "Enter your password").max(200), code: codeSchema }).parse(Object.fromEntries(form));
    await disableTwoStep(me.id, d.password, d.code);
    await audit(me.id, "user.two_step_off", "user", me.id, { self: true, ...(me.role === "ADMIN" ? { alert: true } : {}) });
    revalidatePath("/settings");
  }, "Two-step sign-in is off");
}

const reauthSchema = z.object({ password: z.string().max(200), code: z.string().trim().max(20).optional() });

/**
 * "Confirm it's you" on its own: opens export, purge and erase on this device for 10 minutes.
 */
export async function confirmItsYouAction(input: { password: string; code?: string }) {
  return run(async () => {
    const me = await actionUser();
    await confirmIdentity(me.id, reauthSchema.parse({ password: input.password, code: input.code || undefined }));
  });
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
    await Promise.all([
      setSetting("agencyName", d.agencyName),
      setSetting("defaultShare", String(d.defaultShare)),
      setSetting("aiLanguage", d.aiLanguage),
    ]);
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
});

function purgeWhere(days: number) {
  return {
    status: { in: ["NOT_INTERESTED", "REJECTED"] },
    updatedAt: { lt: new Date(Date.now() - days * 86400000) },
    sales: { none: { status: "APPROVED" } },
  };
}

/** Step 1: tell the admin exactly what would be deleted. Nothing is changed. */
export async function purgePreviewAction(days: number) {
  return run(async () => {
    await actionUser(["ADMIN"]);
    const d = purgeSchema.parse({ days });
    const where = purgeWhere(d.days);
    const [count, dnc] = await Promise.all([db.lead.count({ where }), db.lead.count({ where: { ...where, dnc: true } })]);
    return { count, dnc, days: d.days };
  });
}

/** Step 2: delete. Do-Not-Call numbers stay blocked through the hash-only suppression list. */
export async function purgeLeadsAction(days: number) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    const d = purgeSchema.parse({ days });
    await requireRecentAuth();
    const where = purgeWhere(d.days);
    const result = await db.$transaction(async (tx) => {
      const dnc = await tx.lead.findMany({ where: { ...where, dnc: true }, select: { phoneHash: true } });
      if (dnc.length) {
        await tx.suppression.createMany({
          data: dnc.map((l) => ({ phoneHash: l.phoneHash, reason: "Do-Not-Call (kept after retention delete)" })),
          skipDuplicates: true,
        });
      }
      const res = await tx.lead.deleteMany({ where });
      return { count: res.count, dncKept: dnc.length };
    });
    await audit(me.id, "lead.purge", "lead", undefined, { count: result.count, olderThanDays: d.days, dncKept: result.dncKept });
    revalidatePath("/settings");
    revalidatePath("/leads");
    return result;
  }, "Old leads deleted");
}

const eraseSchema = z.object({ phone: z.string().trim().min(10, "Enter the customer's 10-digit mobile number").max(20) });

/** Find one customer by full mobile number (admin only) so their data can be erased on request. */
export async function findCustomerAction(phone: string) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    const d = eraseSchema.parse({ phone });
    const n = normalizePhone(d.phone);
    if (!n) throw new Error("Enter a valid 10-digit mobile number");
    const hash = phoneHash(n);
    const [lead, suppressed] = await Promise.all([
      db.lead.findUnique({
        where: { phoneHash: hash },
        select: { id: true, name: true, status: true, dnc: true, _count: { select: { activities: true, sales: true } }, sales: { where: { status: "APPROVED" }, select: { id: true } } },
      }),
      db.suppression.findUnique({ where: { phoneHash: hash } }),
    ]);
    await audit(me.id, "lead.erase_lookup", "lead", lead?.id, { found: !!lead });
    if (!lead) return { found: false as const, suppressed: !!suppressed };
    return {
      found: true as const,
      suppressed: !!suppressed,
      id: lead.id,
      name: lead.name,
      dnc: lead.dnc,
      activities: lead._count.activities,
      sales: lead._count.sales,
      approvedSales: lead.sales.length,
    };
  });
}

/**
 * Erase one customer's data (DPDP erasure request). The lead, its calls, notes and
 * sales are deleted. When `block` is set (or the lead was Do-Not-Call) only a keyed
 * hash of the number is kept so the customer is never added or called again.
 */
export async function eraseLeadAction(leadId: string, block: boolean) {
  return run(async () => {
    const me = await actionUser(["ADMIN"]);
    const id = z.string().min(1).max(40).parse(leadId);
    await requireRecentAuth();
    const lead = await db.lead.findUnique({ where: { id }, select: { id: true, phoneHash: true, dnc: true, status: true, _count: { select: { sales: true } } } });
    if (!lead) throw new Error("Customer not found");
    const keep = block || lead.dnc;
    await db.$transaction(async (tx) => {
      if (keep) {
        await tx.suppression.upsert({
          where: { phoneHash: lead.phoneHash },
          create: { phoneHash: lead.phoneHash, reason: "Erased on customer request" },
          update: {},
        });
      }
      await tx.lead.delete({ where: { id } });
    });
    // No name or number in the audit entry: the point is that the data is gone.
    await audit(me.id, "lead.erase", "lead", undefined, { status: lead.status, salesDeleted: lead._count.sales, blockedFromRecontact: keep });
    revalidatePath("/leads");
    revalidatePath("/sales");
    revalidatePath("/earnings");
    return { blocked: keep };
  }, "Customer data erased");
}
