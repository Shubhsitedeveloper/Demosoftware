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
  // The password passed here sits in shell history, so the admin must choose a new one on first sign-in.
  await db.user.create({ data: { name, email, passwordHash: await bcrypt.hash(password, 12), role: "ADMIN", payoutShare: 100, mustChangePassword: true } });
  console.log(`Admin created: ${email}. You will be asked to choose a new password when you first sign in.`);
}

main().catch((e) => { console.error(e.message); process.exit(1); }).finally(() => db.$disconnect());
