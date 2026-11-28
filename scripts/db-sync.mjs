// Runs during the Vercel build. Only the production deployment may change the database schema;
// preview deployments must never touch it.
import { execSync } from "node:child_process";

if (process.env.VERCEL && process.env.VERCEL_ENV !== "production") {
  console.log(`[db-sync] ${process.env.VERCEL_ENV} build: schema left unchanged.`);
} else {
  execSync("npx prisma db push --skip-generate", { stdio: "inherit" });
}
