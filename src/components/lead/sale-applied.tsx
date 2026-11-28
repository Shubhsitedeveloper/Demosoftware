"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ClipboardCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { markAppliedAction } from "./actions";

/** One tap on the lead's own link row once the customer has finished the GroMo form. */
export function MarkAppliedButton({ saleId, product }: { saleId: string; product: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function save() {
    if (pending) return;
    setError(null);
    start(async () => {
      const r = await markAppliedAction({ saleId, reference });
      if (!r.ok) { setError(r.error); return; }
      toast.success("Marked as applied. The lead and the sale are both updated.");
      setOpen(false);
      setReference("");
      router.refresh();
    });
  }

  return (
    <>
      <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setOpen(true)}>
        <ClipboardCheck className="h-3.5 w-3.5 text-primary" aria-hidden /> Mark applied
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Customer has applied"
        description={`Confirm that the customer finished the application for the ${product}.`}
        className="sm:max-w-md"
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
            <Button onClick={save} loading={pending}>Mark applied</Button>
          </>
        }
      >
        <form onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Field
            label="GroMo reference (optional)"
            htmlFor={`ref-${saleId}`}
            hint="The application or lead ID shown in the GroMo app. It lets the GroMo report match this sale automatically."
            error={error}
          >
            <Input id={`ref-${saleId}`} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} autoComplete="off" placeholder="e.g. GRM123456" />
          </Field>
        </form>
      </Dialog>
    </>
  );
}
