/**
 * Runs before every database test file. Only the Next.js request APIs are replaced:
 * cookies() and headers() read a per-test fake request, redirect()/notFound() throw
 * like Next does, and revalidatePath() does nothing. Everything else is the real code.
 */
import { afterAll, beforeEach, vi } from "vitest";
import { cookieJar, resetRequest, requestHeaders } from "./request";

vi.mock("next/headers", () => ({
  cookies: async () => cookieJar(),
  headers: async () => requestHeaders(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
}));

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

beforeEach(() => resetRequest());

afterAll(async () => {
  const { db } = await import("@/lib/db");
  await db.$disconnect();
});
