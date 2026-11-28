import "server-only";
import { ZodError } from "zod";

export type ActionResult<T = undefined> = { ok: true; data: T; message?: string } | { ok: false; error: string };

/** Wrap a server action body: converts thrown errors into a friendly result. */
export async function run<T>(fn: () => Promise<T>, message?: string): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn(), message };
  } catch (e) {
    if (e instanceof ZodError) return { ok: false, error: e.issues[0]?.message ?? "Invalid input" };
    const msg = e instanceof Error ? e.message : "Something went wrong";
    // Database and other unexpected failures are logged for the developer and never shown to the user.
    const internal = !(e instanceof Error) || /^Prisma|TypeError|RangeError|ReferenceError|SyntaxError/.test(e.constructor.name) || /prisma|postgres|ECONN|ETIMEDOUT|invocation|\bP\d{4}\b/i.test(msg);
    if (internal) console.error("[action]", e);
    return { ok: false, error: internal ? "Something went wrong on our side. Please try again." : msg };
  }
}
