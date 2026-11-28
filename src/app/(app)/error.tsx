"use client";

import { useEffect } from "react";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-6 py-20 text-center" role="alert">
      <span className="mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-danger-soft text-danger"><TriangleAlert className="h-6 w-6" aria-hidden /></span>
      <h1 className="text-lg font-semibold">This page could not load</h1>
      <p className="mt-1.5 text-sm text-fg-muted">Your data is safe. Try again, and if it keeps happening share this code with your admin{error.digest ? `: ${error.digest}` : "."}</p>
      <div className="mt-5 flex gap-2">
        <Button onClick={reset}>Try again</Button>
        {/* A full page load on purpose: it recovers even when the client router itself is what failed. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/dashboard" className="inline-flex h-11 items-center rounded-xl border border-border-strong px-4 text-sm font-medium md:h-10">Go to dashboard</a>
      </div>
    </div>
  );
}
