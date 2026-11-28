import { describe, expect, it } from "vitest";
import { diffResult, isSchemaChangeAllowed, migrationNames, syncPlan } from "../../../scripts/db-sync-core.mjs";
import { testDatabaseUrl } from "../../../tests/db/url.mjs";

describe("db-sync decisions", () => {
  it("only production (or a non-Vercel host) may change the schema", () => {
    expect(isSchemaChangeAllowed({})).toBe(true);
    expect(isSchemaChangeAllowed({ VERCEL: "1", VERCEL_ENV: "production" })).toBe(true);
    expect(isSchemaChangeAllowed({ VERCEL: "1", VERCEL_ENV: "preview" })).toBe(false);
    expect(isSchemaChangeAllowed({ VERCEL: "1", VERCEL_ENV: "development" })).toBe(false);
    expect(isSchemaChangeAllowed({ VERCEL: "1" })).toBe(false);
  });

  it("baselines only a database that has tables but no migration history", () => {
    expect(syncPlan({ tableCount: 0, hasMigrationsTable: false })).toBe("deploy");
    expect(syncPlan({ tableCount: 15, hasMigrationsTable: false })).toBe("baseline");
    expect(syncPlan({ tableCount: 16, hasMigrationsTable: true })).toBe("deploy");
  });

  it("reads prisma migrate diff --exit-code", () => {
    expect(diffResult(0)).toBe("match");
    expect(diffResult(2)).toBe("differs");
    expect(diffResult(1)).toBe("error");
    expect(diffResult(null)).toBe("error");
  });

  it("lists migration folders in apply order and ignores files", () => {
    expect(
      migrationNames([
        { name: "20270101000000_sale_ledger", isDirectory: true },
        { name: "migration_lock.toml", isDirectory: false },
        { name: "0_init", isDirectory: true },
        { name: ".DS_Store", isDirectory: false },
      ]),
    ).toEqual(["0_init", "20270101000000_sale_ledger"]);
  });
});

describe("test database URL", () => {
  it("replaces the schema and keeps everything else", () => {
    const u = new URL(testDatabaseUrl("postgresql://u:p@db.example:5432/app?schema=public&sslmode=require", "test_ab12"));
    expect(u.searchParams.get("schema")).toBe("test_ab12");
    expect(u.searchParams.get("sslmode")).toBe("require");
    expect(u.pathname).toBe("/app");
    expect(u.searchParams.get("connection_limit")).toBe("20");
  });

  it("refuses anything that is not a test schema or not PostgreSQL", () => {
    expect(() => testDatabaseUrl("postgresql://localhost/app", "public")).toThrow(/Refusing/);
    expect(() => testDatabaseUrl("postgresql://localhost/app", 'test_x"; drop')).toThrow(/Refusing/);
    expect(() => testDatabaseUrl("mysql://localhost/app", "test_a")).toThrow(/postgresql/);
  });
});
