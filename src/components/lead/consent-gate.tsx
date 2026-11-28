"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { recordConsentAction } from "./actions";

const SOURCES = ["Customer agreed on a call", "Customer filled our enquiry form", "Customer messaged us first", "Referred customer confirmed", "Other"];

/**
 * Shown in place of Call / WhatsApp when a lead has no consent on record.
 * Contacting a customer without consent is blocked on the server as well.
 */
export function ConsentGate({ leadId, onRecorded, compact }: { leadId: string; onRecorded?: () => void; compact?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState(SOURCES[0]);
  const [other, setOther] = useState("");
  const [pending, start] = useTransition();

  function save() {
    const value = source === "Other" ? other.trim() : source;
    if (value.length < 3) { toast.error("Say how the customer gave consent"); return; }
    start(async () => {
      const r = await recordConsentAction(leadId, value);
      if (!r.ok) { toast.error(r.error); return; }
      toast.success("Consent recorded. You can contact this customer now.");
      setOpen(false);
      onRecorded?.();
      router.refresh();
    });
  }

  return (
    <div className="rounded-xl border border-warning/40 bg-warning-soft p-3">
      <p className="flex items-start gap-2 text-[13px] font-medium text-warning">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>No consent on record. {compact ? "Record it before you call or message." : "Calls and WhatsApp are locked until the customer's consent is recorded."}</span>
      </p>
      <Button type="button" variant="outline" className="mt-2.5 w-full bg-surface" onClick={() => setOpen(true)}>
        <ShieldCheck className="h-4 w-4 text-success" aria-hidden /> Record consent
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Record customer consent"
        description="Only record consent the customer has really given. It is saved with your name, the date and the time."
        className="sm:max-w-md"
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
            <Button onClick={save} loading={pending}>Save consent</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="How did the customer agree to be contacted?" htmlFor={`cs-${leadId}`}>
            <Select id={`cs-${leadId}`} value={source} onChange={(e) => setSource(e.target.value)}>
              {SOURCES.map((s) => <option key={s}>{s}</option>)}
            </Select>
          </Field>
          {source === "Other" && (
            <Field label="Describe it" htmlFor={`cso-${leadId}`}>
              <Input id={`cso-${leadId}`} value={other} onChange={(e) => setOther(e.target.value)} maxLength={120} placeholder="e.g. Signed form at the mall stall" />
            </Field>
          )}
        </div>
      </Dialog>
    </div>
  );
}
