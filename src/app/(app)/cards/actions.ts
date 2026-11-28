"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { EMPLOYMENT } from "@/lib/constants";

const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === "https:" && !!u.hostname;
    } catch {
      return false;
    }
  }, "The link must start with https://")
  .refine((v) => {
    // Optional allowlist (LINK_HOSTS="gromo.in,gromo.app"): stops anyone saving a non-GroMo link.
    const hosts = (process.env.LINK_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
    if (!hosts.length) return true;
    try {
      const host = new URL(v).hostname.toLowerCase();
      return hosts.some((h) => host === h || host.endsWith(`.${h}`));
    } catch {
      return false;
    }
  }, "Only GroMo links are allowed here. Ask your admin if this link is correct.");

export async function saveMyLinkAction(input: { productId: string; url: string }) {
  return run(async () => {
    const user = await actionUser();
    const v = z.object({ productId: z.string().min(1).max(40), url: z.union([z.literal(""), httpsUrl]) }).parse(input);
    const product = await db.product.findUnique({ where: { id: v.productId }, select: { id: true } });
    if (!product) throw new Error("Card not found");
    if (!v.url) {
      await db.productLink.deleteMany({ where: { userId: user.id, productId: v.productId } });
    } else {
      await db.productLink.upsert({
        where: { userId_productId: { userId: user.id, productId: v.productId } },
        create: { userId: user.id, productId: v.productId, url: v.url },
        update: { url: v.url },
      });
    }
    await audit(user.id, "product_link.save", "product", v.productId, { cleared: !v.url });
    revalidatePath("/cards");
    return null;
  }, "Link saved");
}

const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

const productSchema = z.object({
  id: z.string().max(40).optional(),
  name: z.string().trim().min(2, "Enter the card name").max(80),
  bank: z.string().trim().min(2, "Enter the bank name").max(80),
  joiningFee: int(0, 100000),
  annualFee: int(0, 100000),
  minIncome: int(0, 10_000_000),
  minCibil: int(0, 900),
  minAge: int(18, 100),
  maxAge: int(18, 100),
  employment: z.array(z.enum(EMPLOYMENT)).min(1, "Select at least one employment type"),
  cities: z.string().trim().max(1000).transform((v) => v || "ALL"),
  ltf: z.boolean(),
  highlights: z.string().trim().max(2000),
  commission: int(0, 1_000_000),
  defaultLink: z.union([z.literal(""), httpsUrl]).transform((v) => v || null),
  active: z.boolean(),
});
export type ProductInput = z.input<typeof productSchema>;

export async function upsertProductAction(input: ProductInput) {
  return run(async () => {
    const user = await actionUser(["ADMIN"]);
    const { id, employment, ...v } = productSchema.parse(input);
    if (v.minAge > v.maxAge) throw new Error("Minimum age cannot be greater than maximum age");
    const data = { ...v, employment: employment.join(",") };
    if (id) {
      await db.product.update({ where: { id }, data });
      await audit(user.id, "product.update", "product", id, { name: v.name, bank: v.bank });
    } else {
      const p = await db.product.create({ data });
      await audit(user.id, "product.create", "product", p.id, { name: v.name, bank: v.bank });
    }
    revalidatePath("/cards");
    return null;
  }, input.id ? "Card updated" : "Card added");
}

export async function toggleProductAction(input: { id: string; active: boolean }) {
  return run(async () => {
    const user = await actionUser(["ADMIN"]);
    const v = z.object({ id: z.string().min(1).max(40), active: z.boolean() }).parse(input);
    await db.product.update({ where: { id: v.id }, data: { active: v.active } });
    await audit(user.id, "product.update", "product", v.id, { active: v.active });
    revalidatePath("/cards");
    return null;
  }, input.active ? "Card activated" : "Card deactivated");
}
