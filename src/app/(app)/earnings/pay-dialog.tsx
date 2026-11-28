"use client";

import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { Ban, HandCoins } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { formatINR, monthLabel } from "@/lib/format";
import { markPaid, voidPayout } from "./actions";

/** RFC 4122 v4 id; works on plain http too, where crypto.randomUUID is unavailable. */
function newRequestKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function PayButton({ userId, name, month, due }: { userId: string; name: string; month: string; due: number }) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [requestKey, setRequestKey] = useState("");
  const [amount, setAmount] = useState(String(due));
  const [note, setNote] = useState("");
  const [overpay, setOverpay] = useState(false);
  const [pending, start] = useTransition();

  const value = Math.round(Number(amount) || 0);
  const over = value > due;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pending || !value || (over && !overpay)) return;
    start(async () => {
      const res = await markPaid({ userId, month, amount: value, note: note || undefined, requestKey, allowOverpay: over && overpay });
      if (res.ok) {
        toast.success(res.data.duplicate ? "This payment was already recorded" : `Marked ${formatINR(value)} as paid to ${name}`);
        setOpen(false);
      } else toast.error(res.error);
    });
  };

  return (
    <>
      <Button
        size="sm"
        variant={due > 0 ? "success" : "outline"}
        onClick={() => {
          setAmount(String(due));
          setNote("");
          setOverpay(false);
          setRequestKey(newRequestKey()); // one key per dialog open = one payment at most
          setOpen(true);
        }}
      >
        <HandCoins className="h-3.5 w-3.5" aria-hidden /> Mark paid
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Record a payment"
        description={`${name} · ${monthLabel(month)}`}
        className="sm:max-w-sm"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
            <Button type="submit" form={formId} loading={pending} disabled={!value || (over && !overpay)}>Mark {value ? formatINR(value) : ""} paid</Button>
          </>
        }
      >
        <form id={formId} onSubmit={submit} className="space-y-4">
          <Field label="Amount (₹)" htmlFor={`${formId}-amt`} hint={due > 0 ? `Due: ${formatINR(due)}` : "Nothing is due for this month"}>
            <Input id={`${formId}-amt`} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 8))} className="tnum" autoFocus />
          </Field>
          {over && (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-warning-soft p-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--primary)]" checked={overpay} onChange={(e) => setOverpay(e.target.checked)} />
              <span><span className="font-medium">Pay more than due</span><span className="block text-fg-muted">{formatINR(value - due)} more than the {formatINR(due)} due. It will show as overpaid until it is earned.</span></span>
            </label>
          )}
          <Field label="Note (optional)" htmlFor={`${formId}-note`}>
            <Input id={`${formId}-note`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="UPI reference, bank transfer…" />
          </Field>
        </form>
      </Dialog>
    </>
  );
}

export function VoidPayoutButton({ payoutId, amount, name }: { payoutId: string; amount: number; name: string }) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pending || reason.trim().length < 3) return;
    start(async () => {
      const res = await voidPayout({ payoutId, reason });
      if (res.ok) {
        toast.success("Payment voided");
        setOpen(false);
      } else toast.error(res.error);
    });
  };

  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => { setReason(""); setOpen(true); }} aria-label={`Void payment of ${formatINR(amount)}`}>
        <Ban className="h-3.5 w-3.5" aria-hidden /> Void
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Void this payment?"
        description={`${formatINR(amount)} to ${name}`}
        className="sm:max-w-sm"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>Keep payment</Button>
            <Button type="submit" form={formId} variant="danger" loading={pending} disabled={reason.trim().length < 3}>Void payment</Button>
          </>
        }
      >
        <form id={formId} onSubmit={submit} className="space-y-3">
          <p className="text-sm text-fg-muted">Use this when a payment was entered by mistake. It stays in the history, marked as void, and the amount becomes due again.</p>
          <Field label="Reason" htmlFor={`${formId}-reason`}>
            <Input id={`${formId}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Entered twice, wrong agent…" autoFocus />
          </Field>
        </form>
      </Dialog>
    </>
  );
}
