import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

/** Applies the committed migrations to the throwaway schema, and drops the schema when the run ends. */
export async function setup() {
  const url = process.env.TEST_DB_URL!;
  const schema = process.env.TEST_DB_SCHEMA!;
  execFileSync("npx", ["prisma", "migrate", "deploy"], {
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, DATABASE_URL: url, DATABASE_URL_UNPOOLED: url },
  });
  console.log(`[test:db] migrations applied to schema ${schema}`);

  return async () => {
    const db = new PrismaClient({ datasourceUrl: url });
    try {
      if (!/^test_[a-z0-9_]+$/.test(schema)) throw new Error(`Refusing to drop schema "${schema}"`);
      await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      console.log(`[test:db] schema ${schema} dropped`);
    } finally {
      await db.$disconnect();
    }
  };
}
