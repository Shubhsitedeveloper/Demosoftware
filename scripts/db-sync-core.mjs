// Pure decisions for scripts/db-sync.mjs, kept apart so they can be unit tested.

/** Preview (and development) builds on Vercel must never change the database. */
export function isSchemaChangeAllowed(env) {
  return !env.VERCEL || env.VERCEL_ENV === "production";
}

/**
 * What to do with the target database before `prisma migrate deploy`.
 * - "deploy": empty database, or one already managed by migrations.
 * - "baseline": tables exist but no migration history, i.e. it was created with `prisma db push`.
 *   Its live schema must match prisma/schema.prisma before the migrations are marked as applied.
 */
export function syncPlan({ tableCount, hasMigrationsTable }) {
  if (hasMigrationsTable) return "deploy";
  return tableCount > 0 ? "baseline" : "deploy";
}

/** `prisma migrate diff --exit-code`: 0 = no difference, 2 = difference, anything else = the command failed. */
export function diffResult(exitCode) {
  if (exitCode === 0) return "match";
  if (exitCode === 2) return "differs";
  return "error";
}

/** Migration folder names in the order Prisma applies them (lexicographic), ignoring files such as migration_lock.toml. */
export function migrationNames(entries) {
  return entries
    .filter((e) => e.isDirectory && /^[0-9A-Za-z_\-]+$/.test(e.name))
    .map((e) => e.name)
    .sort();
}

/**
 * First line of a migration whose SQL can safely run again. A database created with `prisma db push` never got
 * the triggers and backfills that migrations write by hand, so after adopting one db-sync runs these again.
 */
const RERUN_MARKER = /^--\s*db-sync:\s*rerun-on-baseline\b/m;
export function rerunsOnBaseline(sql) {
  return RERUN_MARKER.test(String(sql ?? ""));
}

/**
 * How to adopt a db-push database. `matched` is the index (in `names`) of the newest migration whose resulting
 * schema equals the live one, -1 when none does. Only those migrations are marked as applied, so
 * `migrate deploy` still runs every later one (with its triggers and backfills); the marked ones that can run
 * again are run again. null = the database matches no migration and cannot be adopted as it is.
 */
export function baselinePlan(names, matched, rerunnable) {
  if (!Number.isInteger(matched) || matched < 0 || matched >= names.length) return null;
  const resolve = names.slice(0, matched + 1);
  return { resolve, rerun: resolve.filter((n) => rerunnable.has(n)) };
}

/** Database objects the app relies on that `prisma migrate diff` cannot see. Checked after every deploy. */
export const REQUIRED_TRIGGERS = [{ table: "Sale", trigger: "Sale_referenceKey" }];

/** The required triggers missing from `present` (rows of { table, trigger }). */
export function missingTriggers(present) {
  const have = new Set(present.map((r) => `${r.table}.${r.trigger}`));
  return REQUIRED_TRIGGERS.filter((r) => !have.has(`${r.table}.${r.trigger}`));
}

/** `url` with its ?schema= set to `schema` (a scratch schema in the same database). */
export function withSchema(url, schema) {
  const u = new URL(url);
  u.searchParams.set("schema", schema);
  return u.toString();
}
