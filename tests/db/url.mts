/** The test database URL: `base` with its `schema` parameter replaced (Prisma puts every table in that schema). */
export function testDatabaseUrl(base: string, schema: string): string {
  if (!/^test_[a-z0-9_]+$/.test(schema)) throw new Error(`Refusing schema name "${schema}": test schemas must be test_<letters/digits>.`);
  const u = new URL(base);
  if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error("TEST_DATABASE_URL must be a postgresql:// URL.");
  u.searchParams.set("schema", schema);
  // Parallel-request tests open many connections at once.
  if (!u.searchParams.has("connection_limit")) u.searchParams.set("connection_limit", "20");
  return u.toString();
}
