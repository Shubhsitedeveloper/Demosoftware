"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { buttonClass } from "@/components/ui/button";
import { ConfirmItsYouForm } from "../confirm-its-you";

export function ConfirmStep({ twoStep, next, back, download, backLabel }: { twoStep: boolean; next: string; back: string; download: boolean; backLabel: string }) {
  const router = useRouter();
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <div className="space-y-4" role="status">
        <p className="flex items-center gap-2 text-sm"><CheckCircle2 className="h-4 w-4 text-success" aria-hidden /> Confirmed. Your download is starting.</p>
        <div className="flex flex-wrap justify-end gap-2">
          <a href={next} className={buttonClass("outline", "md")}>Download again</a>
          <Link href={back} className={buttonClass("primary", "md")}>{backLabel}</Link>
        </div>
      </div>
    );
  }
  return (
    <ConfirmItsYouForm
      twoStep={twoStep}
      submitLabel={download ? "Confirm and download" : "Confirm"}
      onCancel={() => router.push(back)}
      onConfirmed={() => {
        if (!download) return router.replace(next);
        setDone(true);
        // A file download: the browser stays on this page.
        window.location.assign(next);
      }}
    />
  );
}
