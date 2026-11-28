/**
 * Create the first admin on an empty production database.
 *   ADMIN_EMAIL=you@agency.in ADMIN_PASSWORD='a-long-password-1' ADMIN_NAME='Your Name' npm run create-admin
 */
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const db = new PrismaClient();

async function main() {
  const email = (process.env.ADMIN_EMAIL ?? "").toLowerCase().trim();
  const password = process.env.ADMIN_PASSWORD ?? "";
  const name = process.env.ADMIN_NAME?.trim() || "Admin";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Set ADMIN_EMAIL to a valid email address.");
  if (password.length < 10 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) throw new Error("ADMIN_PASSWORD needs 10+ characters with letters and digits.");
  if (await db.user.findUnique({ where: { email } })) throw new Error("A user with this email already exists.");
  await db.user.create({ data: { name, email, passwordHash: await bcrypt.hash(password, 12), role: "ADMIN", payoutShare: 100 } });
  console.log(`Admin created: ${email}`);
}

main().catch((e) => { console.error(e.message); process.exit(1); }).finally(() => db.$disconnect());
