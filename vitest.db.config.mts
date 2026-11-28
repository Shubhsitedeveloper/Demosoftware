/**
 * Database tests (`npm run test:db`): the real server functions against a throwaway PostgreSQL schema.
 * The schema is named test_<random> inside the database in TEST_DATABASE_URL (else DATABASE_URL), created by
 * applying prisma/migrations, and dropped afterwards. Nothing outside that schema is read or written.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { testDatabaseUrl } from "./tests/db/url.mts";

const base = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
if (!base) throw new Error("test:db needs TEST_DATABASE_URL or DATABASE_URL (a PostgreSQL database; only a throwaway schema in it is used).");
const schema = `test_${randomBytes(6).toString("hex")}`;
const url = testDatabaseUrl(base, schema);
// Read by globalSetup (this process) and passed to the test workers below.
process.env.TEST_DB_SCHEMA = schema;
process.env.TEST_DB_URL = url;

export default defineConfig({
  resolve: {
    alias: {
      "server-only": fileURLToPath(new URL("./src/lib/__tests__/empty.ts", import.meta.url)),
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/db/**/*.test.ts"],
    globalSetup: ["tests/db/global-setup.ts"],
    setupFiles: ["tests/db/setup.ts"],
    // One schema for every file: run files one after another (tests inside a file still race on purpose).
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: {
      DATABASE_URL: url,
      DATABASE_URL_UNPOOLED: url,
      // Throwaway keys: the real ones are never needed, and test data must not be readable with them.
      ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      HASH_KEY: randomBytes(32).toString("base64"),
      COOKIE_SECURE: "false",
      TRUST_PROXY: "",
      VERCEL: "",
      GEMINI_API_KEY: "",
    },
  },
});
