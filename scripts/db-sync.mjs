// Runs during the Vercel build (and on any host before `next build`). Only the production deployment may change the
// database schema; preview deployments must never touch it.
//
// Production applies the committed migrations in prisma/migrations with `prisma migrate deploy`.
// A database created earlier with `prisma db push` has tables but no migration history. It is adopted ("baselined")
// by finding the newest migration whose resulting schema equals the live one (each migration is replayed into a
// scratch schema and compared): only those migrations are marked as applied, so `migrate deploy` still runs every
// later one with its hand-written triggers and backfills, and marked migrations that are safe to run again
// ("-- db-sync: rerun-on-baseline") are run again. If no migration matches, the build stops and nothing is changed.
// After every deploy the triggers the app relies on are checked (`migrate diff` cannot see triggers).
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  baselinePlan, diffResult, isSchemaChangeAllowed, migrationNames, missingTriggers, REQUIRED_TRIGGERS, rerunsOnBaseline, syncPlan, withSchema,
} from "./db-sync-core.mjs";

const SCHEMA = "prisma/schema.prisma";
const prisma = (args, opts = {}) => execFileSync("npx", ["prisma", ...args], { stdio: "inherit", ...opts });

function fail(message) {
  console.error(`\n[db-sync] ERROR: ${message}\n`);
  process.exit(1);
}

/** Live schema vs prisma/schema.prisma (or another datamodel file). Returns the result and the SQL that would close the gap. */
function compareLiveSchema(url, datamodel = SCHEMA) {
  const r = spawnSync(
    "npx",
    ["prisma", "migrate", "diff", "--from-url", url, "--to-schema-datamodel", datamodel, "--script", "--exit-code"],
    { encoding: "utf8" },
  );
  return { result: diffResult(r.status), sql: (r.stdout || "").trim(), stderr: (r.stderr || "").trim() };
}

const migrationFile = (name) => `prisma/migrations/${name}/migration.sql`;

/**
 * Index of the newest migration whose resulting schema equals the live database (-1 = none). Every migration is
 * applied in turn to a scratch schema in the same database (dropped afterwards); after each one the scratch
 * schema is introspected and the live database compared with that datamodel (a URL-to-URL diff would also
 * compare the schema names).
 */
async function newestMatchingMigration(url, names) {
  const scratch = `_dbsync_${randomBytes(4).toString("hex")}`;
  const scratchUrl = withSchema(url, scratch);
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient({ datasourceUrl: url });
  const dir = mkdtempSync(join(tmpdir(), "db-sync-"));
  const pullSchema = join(dir, "scratch.prisma");
  const pulled = join(dir, "pulled.prisma");
  writeFileSync(pullSchema, 'datasource db {\n  provider = "postgresql"\n  url      = env("DB_SYNC_SCRATCH_URL")\n}\n');
  let matched = -1;
  try {
    await db.$executeRawUnsafe(`CREATE SCHEMA "${scratch}"`);
    for (const [i, name] of names.entries()) {
      execFileSync("npx", ["prisma", "db", "execute", "--url", scratchUrl, "--file", migrationFile(name)], { stdio: ["ignore", "ignore", "inherit"] });
      const model = execFileSync("npx", ["prisma", "db", "pull", "--schema", pullSchema, "--print"], {
        encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, DB_SYNC_SCRATCH_URL: scratchUrl },
      });
      writeFileSync(pulled, model);
      const cmp = compareLiveSchema(url, pulled);
      if (cmp.result === "error") throw new Error(`could not compare the live database with migration ${name}.\n${cmp.stderr}`);
      if (cmp.result === "match") matched = i;
    }
  } finally {
    await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${scratch}" CASCADE`).catch(() => {});
    await db.$disconnect();
    rmSync(dir, { recursive: true, force: true });
  }
  return matched;
}

/** Fails the deploy when a trigger the app relies on is missing (a dropped trigger passes `migrate diff`). */
async function checkTriggers() {
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient();
  try {
    const rows = await db.$queryRaw`
      SELECT c.relname AS "table", t.tgname AS "trigger"
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND NOT t.tgisinternal AND t.tgenabled <> 'D'`;
    const missing = missingTriggers(rows);
    if (missing.length) {
      fail(
        `required trigger(s) missing: ${missing.map((m) => `${m.trigger} on "${m.table}"`).join(", ")}.\n` +
          `GroMo report matching and the reference checks depend on them. Run the repair migration once:\n` +
          `  npx prisma db execute --file ${migrationFile("20261128180000_sale_reapplications_and_reference_repair")}\nthen redeploy.`,
      );
    }
    console.log(`[db-sync] Triggers present: ${REQUIRED_TRIGGERS.map((t) => t.trigger).join(", ")}.`);
  } finally {
    await db.$disconnect();
  }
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
  const names = migrationNames(
    readdirSync("prisma/migrations", { withFileTypes: true }).map((e) => ({ name: e.name, isDirectory: e.isDirectory() })),
  );

  let cmp = compareLiveSchema(url);
  if (cmp.result === "error") fail(`could not compare the live database with ${SCHEMA}.\n${cmp.stderr}`);
  let matched = cmp.result === "match" ? names.length - 1 : await newestMatchingMigration(url, names).catch((e) => fail(e.message));
  if (matched < 0 && process.env.DB_BASELINE_PUSH === "1") {
    // One-time, opt-in: bring a db-push database up to the current schema. Without --accept-data-loss, Prisma refuses
    // any change that could drop or lose data, so this can only add things. The migrations that can run again
    // then restore what db push never creates (triggers, backfills).
    console.log("[db-sync] DB_BASELINE_PUSH=1: applying the additive difference with `prisma db push` first.");
    try {
      prisma(["db", "push", "--skip-generate"]);
    } catch {
      fail("`prisma db push` refused the change (see above). It would lose data, so nothing was changed. Fix the database by hand.");
    }
    cmp = compareLiveSchema(url);
    if (cmp.result === "match") matched = names.length - 1;
  }
  const plan = baselinePlan(names, matched, new Set(names.filter((n) => rerunsOnBaseline(readFileSync(migrationFile(n), "utf8")))));
  if (!plan) {
    fail(
      `this database was created with \`prisma db push\` and has no migration history, and its schema matches none of the migrations.\n` +
        `Nothing was changed. The difference from ${SCHEMA} (SQL that would bring the database in line) is:\n\n${cmp.sql}\n\n` +
        `Review it. If it only adds things, redeploy once with DB_BASELINE_PUSH=1 (it refuses anything that would lose data),\n` +
        `or apply it yourself, then redeploy without the variable.`,
    );
  }
  console.log(`[db-sync] Existing db-push database matches migration ${names[matched]}: marking ${plan.resolve.join(", ")} as already applied.`);
  for (const name of plan.resolve) prisma(["migrate", "resolve", "--applied", name]);
  for (const name of plan.rerun) {
    console.log(`[db-sync] Running ${name} again (db push never creates its triggers or backfills; it is safe to repeat).`);
    prisma(["db", "execute", "--url", url, "--file", migrationFile(name)]);
  }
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
  await checkTriggers();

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
