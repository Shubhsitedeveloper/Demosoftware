/**
 * Turn off two-step sign-in for one user who lost their phone and recovery codes
 * when no other admin can do it from the Team page. Signs them out everywhere.
 *   USER_EMAIL=you@agency.in DATABASE_URL=... npx tsx scripts/disable-two-step.ts
 */
import { PrismaClient } from "@prisma/client";
import { clearTwoStepWith } from "../src/lib/two-step-reset";

const db = new PrismaClient();

async function main() {
  const email = (process.env.USER_EMAIL ?? "").toLowerCase().trim();
  if (!email) throw new Error("Set USER_EMAIL to the account's email address.");
  const user = await db.user.findUnique({ where: { email }, select: { id: true, totpEnabledAt: true } });
  if (!user) throw new Error("No user with this email.");
  if (!user.totpEnabledAt) {
    console.log("Two-step sign-in is already off for this user.");
    return;
  }
  await clearTwoStepWith(db, user.id, {
    signOut: true,
    also: [db.auditLog.create({ data: { userId: null, action: "user.two_step_off", entity: "user", entityId: user.id, meta: JSON.stringify({ email, by: "script" }), ip: "system" } })],
  });
  console.log(`Two-step sign-in turned off for ${email}. Set it up again from Settings after signing in.`);
}

main().catch((e) => { console.error(e.message); process.exit(1); }).finally(() => db.$disconnect());
