// Runs during the Vercel build (and on any host before `next build`). Only the production deployment may change the
// database schema; preview deployments must never touch it.
//
// Production applies the committed migrations in prisma/migrations with `prisma migrate deploy`.
// A database created earlier with `prisma db push` has tables but no migration history. It is adopted ("baselined")
// only when its live schema matches prisma/schema.prisma exactly; otherwise the build stops and nothing is changed.
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { diffResult, isSchemaChangeAllowed, migrationNames, syncPlan } from "./db-sync-core.mjs";

const SCHEMA = "prisma/schema.prisma";
const prisma = (args, opts = {}) => execFileSync("npx", ["prisma", ...args], { stdio: "inherit", ...opts });

function fail(message) {
  console.error(`\n[db-sync] ERROR: ${message}\n`);
  process.exit(1);
}

/** Live schema vs prisma/schema.prisma. Returns the result and the SQL that would close the gap. */
function compareLiveSchema(url) {
  const r = spawnSync(
    "npx",
    ["prisma", "migrate", "diff", "--from-url", url, "--to-schema-datamodel", SCHEMA, "--script", "--exit-code"],
    { encoding: "utf8" },
  );
  return { result: diffResult(r.status), sql: (r.stdout || "").trim(), stderr: (r.stderr || "").trim() };
}

async function databaseState() {
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient();
  try {
    // current_schema() follows ?schema= in the URL, so this checks the schema Prisma will use.
    const [row] = await db.$queryRaw`
      SELECT
        (SELECT count(*)::int FROM information_schema.tables
          WHERE table_schema = current_schema() AND table_type = 'BASE TABLE') AS "tableCount",
        (to_regclass(quote_ident(current_schema()) || '._prisma_migrations') IS NOT NULL) AS "hasMigrationsTable"`;
    return { tableCount: Number(row.tableCount), hasMigrationsTable: Boolean(row.hasMigrationsTable) };
  } finally {
    await db.$disconnect();
  }
}

async function baseline() {
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!url) fail("DATABASE_URL is not set.");

  let cmp = compareLiveSchema(url);
  if (cmp.result === "differs" && process.env.DB_BASELINE_PUSH === "1") {
    // One-time, opt-in: bring a db-push database up to the current schema. Without --accept-data-loss, Prisma refuses
    // any change that could drop or lose data, so this can only add things.
    console.log("[db-sync] DB_BASELINE_PUSH=1: applying the additive difference with `prisma db push` first.");
    try {
      prisma(["db", "push", "--skip-generate"]);
    } catch {
      fail("`prisma db push` refused the change (see above). It would lose data, so nothing was changed. Fix the database by hand.");
    }
    cmp = compareLiveSchema(url);
  }
  if (cmp.result === "error") fail(`could not compare the live database with ${SCHEMA}.\n${cmp.stderr}`);
  if (cmp.result === "differs") {
    fail(
      `this database was created with \`prisma db push\` and has no migration history, and its schema does not match ${SCHEMA}.\n` +
        `Nothing was changed. The difference (SQL that would bring the database in line) is:\n\n${cmp.sql}\n\n` +
        `Review it. If it only adds things, redeploy once with DB_BASELINE_PUSH=1 (it refuses anything that would lose data),\n` +
        `or apply it yourself, then redeploy without the variable.`,
    );
  }

  const names = migrationNames(
    readdirSync("prisma/migrations", { withFileTypes: true }).map((e) => ({ name: e.name, isDirectory: e.isDirectory() })),
  );
  console.log(`[db-sync] Existing db-push database matches ${SCHEMA}: marking ${names.join(", ")} as already applied.`);
  for (const name of names) prisma(["migrate", "resolve", "--applied", name]);
}

if (!isSchemaChangeAllowed(process.env)) {
  console.log(`[db-sync] ${process.env.VERCEL_ENV} build: schema left unchanged.`);
} else {
  if (syncPlan(await databaseState()) === "baseline") await baseline();
  try {
    prisma(["migrate", "deploy"]);
  } catch {
    fail("`prisma migrate deploy` failed (see above). Fix the migration or the database, then redeploy.");
  }

  // Demo sites only: DEMO_SEED="1" fills an EMPTY database with sample data. It never touches a database that has users.
  if (process.env.DEMO_SEED === "1") {
    const { PrismaClient } = await import("@prisma/client");
    const db = new PrismaClient();
    const users = await db.user.count();
    await db.$disconnect();
    if (users === 0) {
      console.log("[db-sync] Empty database and DEMO_SEED=1: adding sample data.");
      execFileSync("npx", ["tsx", "prisma/seed.ts"], { stdio: "inherit" });
    } else {
      console.log("[db-sync] Database already has users: sample data skipped.");
    }
  }
}
