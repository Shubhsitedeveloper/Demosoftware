/** Parallel-request tests for the attempt counters (npm run test:db, throwaway schema). */
import { afterAll, describe, expect, it } from "vitest";

const prefix = `vitest:${Date.now()}:${Math.random().toString(36).slice(2)}`;

describe("throttleTake under parallel requests", async () => {
  const { throttleTake, throttleRelease, throttleClear } = await import("@/lib/throttle");
  const { db } = await import("@/lib/db");

  afterAll(async () => {
    await db.throttle.deleteMany({ where: { key: { startsWith: prefix } } });
  });

  it("lets exactly `limit` of 200 simultaneous attempts through", async () => {
    const key = `${prefix}:burst`;
    const results = await Promise.all(Array.from({ length: 200 }, () => throttleTake(key, 10, 60_000)));
    expect(results.filter((r) => r.ok)).toHaveLength(10);
    // Every attempt was counted once, with distinct counts 1..200.
    expect(new Set(results.map((r) => r.count)).size).toBe(200);
    const refused = results.find((r) => !r.ok)!;
    expect(refused.retryAfter).toBeGreaterThan(0);
    expect(refused.retryAfter).toBeLessThanOrEqual(60);
  });

  it("release gives one attempt back and clear resets the key", async () => {
    const key = `${prefix}:release`;
    await throttleTake(key, 2, 60_000);
    await throttleTake(key, 2, 60_000);
    expect((await throttleTake(key, 2, 60_000)).ok).toBe(false);
    await throttleRelease(key);
    await throttleRelease(key);
    expect((await throttleTake(key, 2, 60_000)).ok).toBe(true);
    await throttleClear(key);
    expect((await throttleTake(key, 2, 60_000)).count).toBe(1);
  });

  it("starts a new window once the old one has passed", async () => {
    const key = `${prefix}:window`;
    await db.throttle.create({ data: { key, count: 99, resetAt: new Date(Date.now() - 1000) } });
    const r = await throttleTake(key, 5, 60_000);
    expect(r).toMatchObject({ ok: true, count: 1 });
  });
});

describe("two-step challenge attempts under parallel requests", async () => {
  const { takeChallengeAttempt } = await import("@/lib/two-step");
  const { db } = await import("@/lib/db");
  // A throwaway, inactive account (it cannot sign in) that is deleted with its challenge afterwards.
  const email = `${prefix.replace(/[^a-z0-9]/gi, "-")}@example.invalid`;
  let userId = "";

  afterAll(async () => {
    if (userId) await db.user.deleteMany({ where: { id: userId } });
  });

  it("checks at most 5 of 200 simultaneous codes for one sign-in", async () => {
    const u = await db.user.create({ data: { name: "Vitest temp", email, passwordHash: "x", active: false } });
    userId = u.id;
    const c = await db.loginChallenge.create({ data: { tokenHash: `${prefix}:challenge`, userId, expiresAt: new Date(Date.now() + 60_000) } });
    const results = await Promise.all(Array.from({ length: 200 }, () => takeChallengeAttempt(c.id)));
    expect(results.filter(Boolean)).toHaveLength(5);
    expect((await db.loginChallenge.findUniqueOrThrow({ where: { id: c.id } })).attempts).toBe(5);
  });

  it("refuses an expired challenge", async () => {
    const c = await db.loginChallenge.create({ data: { tokenHash: `${prefix}:expired`, userId, expiresAt: new Date(Date.now() - 1000) } });
    expect(await takeChallengeAttempt(c.id)).toBe(false);
  });
});
