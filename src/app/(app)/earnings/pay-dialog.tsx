"use client";

import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { HandCoins, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { formatINR, monthLabel } from "@/lib/format";
import { markPaid } from "./actions";

export function PayButton({ userId, name, month, due }: { userId: string; name: string; month: string; due: number }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [amount, setAmount] = useState(String(due));
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const res = await markPaid({ userId, month, amount: Math.round(Number(amount) || 0), note: note || undefined });
      if (res.ok) {
        toast.success(`${name} ko ${formatINR(Number(amount))} paid mark kiya`);
        ref.current?.close();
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
          ref.current?.showModal();
        }}
      >
        <HandCoins className="h-3.5 w-3.5" /> Pay
      </Button>
      <dialog ref={ref} className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-border bg-surface p-0 text-fg shadow-pop">
        <form onSubmit={submit} className="space-y-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold">Payment record karein</h2>
              <p className="text-sm text-fg-muted">{name} · {monthLabel(month)}</p>
            </div>
            <button type="button" onClick={() => ref.current?.close()} className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-fg-muted hover:bg-surface-2" aria-label="Band karein">
              <X className="h-4 w-4" />
            </button>
          </div>
          <Field label="Amount (₹)" htmlFor={`amt-${userId}`} hint={`Baaki: ${formatINR(due)}`}>
            <Input id={`amt-${userId}`} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} className="tnum" autoFocus />
          </Field>
          <Field label="Note (optional)" htmlFor={`note-${userId}`}>
            <Input id={`note-${userId}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="UPI ref, bank transfer…" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => ref.current?.close()}>Cancel</Button>
            <Button type="submit" loading={pending} disabled={!Number(amount)}>Paid mark karein</Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
