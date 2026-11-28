import Link from "next/link";
import { SearchX } from "lucide-react";

export const metadata = { title: "Page not found" };

/** Shown outside the app shell, e.g. for a page the signed-in role cannot open. */
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-6 py-20 text-center">
      <span className="mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-surface-2 text-fg-subtle"><SearchX className="h-6 w-6" aria-hidden /></span>
      <h1 className="text-lg font-semibold">Page not found</h1>
      <p className="mt-1.5 text-sm text-fg-muted">It may have been moved, or you may not have access to it.</p>
      <Link href="/dashboard" className="mt-5 inline-flex h-11 items-center rounded-xl bg-primary px-4 text-sm font-medium text-on-primary md:h-10">Go to dashboard</Link>
    </main>
  );
}
