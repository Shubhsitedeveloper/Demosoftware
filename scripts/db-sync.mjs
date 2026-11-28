// Runs during the Vercel build. Only the production deployment may change the database schema;
// preview deployments must never touch it.
import { execSync } from "node:child_process";

if (process.env.VERCEL && process.env.VERCEL_ENV !== "production") {
  console.log(`[db-sync] ${process.env.VERCEL_ENV} build: schema left unchanged.`);
} else {
  execSync("npx prisma db push --skip-generate", { stdio: "inherit" });

  // Demo sites only: DEMO_SEED="1" fills an EMPTY database with sample data. It never touches a database that has users.
  if (process.env.DEMO_SEED === "1") {
    const { PrismaClient } = await import("@prisma/client");
    const db = new PrismaClient();
    const users = await db.user.count();
    await db.$disconnect();
    if (users === 0) {
      console.log("[db-sync] Empty database and DEMO_SEED=1: adding sample data.");
      execSync("npx tsx prisma/seed.ts", { stdio: "inherit" });
    } else {
      console.log("[db-sync] Database already has users: sample data skipped.");
    }
  }
}
