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
