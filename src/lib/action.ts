import "server-only";
import { ZodError } from "zod";

export type ActionResult<T = undefined> = { ok: true; data: T; message?: string } | { ok: false; error: string };

/** Wrap a server action body: converts thrown errors into a friendly result. */
export async function run<T>(fn: () => Promise<T>, message?: string): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn(), message };
  } catch (e) {
    if (e instanceof ZodError) return { ok: false, error: e.issues[0]?.message ?? "Galat jaankari" };
    const msg = e instanceof Error ? e.message : "Kuch gadbad ho gayi";
    if (!(e instanceof Error) || /prisma|sqlite|ECONN/i.test(msg)) console.error(e);
    // Never leak internals
    return { ok: false, error: /prisma|sqlite|ECONN|invocation/i.test(msg) ? "Server error, dobara try karein" : msg };
  }
}
