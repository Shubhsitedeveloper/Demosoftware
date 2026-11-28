"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { EMPLOYMENT, EMPLOYMENT_LABEL, LEAD_SOURCES } from "@/lib/constants";
import { createLeadAction, type NewLeadForm } from "./actions";

const empty: NewLeadForm = {
  name: "", phone: "", city: "", monthlyIncome: "", employment: "", cibil: "", age: "", existingCards: "",
  source: "Manual", consent: false as unknown as true, consentSource: "", assignedToId: "",
};

export function LeadForm({ agents, canAssign }: { agents: { id: string; name: string }[]; canAssign: boolean }) {
  const [f, setF] = useState<NewLeadForm>(empty);
  const [error, setError] = useState<{ msg: string; id?: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const set = (k: keyof NewLeadForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF((p) => ({ ...p, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value }));

  const submit = (another: boolean) => (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    start(async () => {
      const r = await createLeadAction(f);
      if (!r.ok) {
        setError({ msg: r.error, id: r.existingId });
        toast.error(r.error);
        return;
      }
      toast.success("Lead saved");
      if (another) setF({ ...empty, source: f.source, assignedToId: f.assignedToId });
      else router.push(`/leads/${r.id}`);
    });
  };

  return (
    <form onSubmit={submit(false)} className="space-y-4" noValidate>
      <Card className="p-5">
        <h2 className="mb-4 text-[15px] font-semibold">Customer</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name *" htmlFor="name"><Input id="name" value={f.name as string} onChange={set("name")} required autoComplete="off" maxLength={120} /></Field>
          <Field label="Mobile number *" htmlFor="phone" hint="10 digits. The +91 prefix is optional.">
            <Input id="phone" type="tel" inputMode="tel" value={f.phone as string} onChange={set("phone")} required maxLength={20} placeholder="98XXXXXXXX" />
          </Field>
          <Field label="City" htmlFor="city"><Input id="city" value={f.city as string} onChange={set("city")} maxLength={60} /></Field>
          <Field label="Source" htmlFor="source">
            <Select id="source" value={f.source as string} onChange={set("source")}>
              {LEAD_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
            </Select>
          </Field>
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="text-[15px] font-semibold">Profile</h2>
        <p className="mb-4 text-[13px] text-fg-muted">Used to suggest the right card and score the lead.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Monthly income (₹)" htmlFor="inc"><Input id="inc" type="number" inputMode="numeric" min={0} value={f.monthlyIncome as string} onChange={set("monthlyIncome")} placeholder="45000" /></Field>
          <Field label="Employment" htmlFor="emp">
            <Select id="emp" value={f.employment as string} onChange={set("employment")}>
              <option value="">Not known</option>
              {EMPLOYMENT.map((e) => <option key={e} value={e}>{EMPLOYMENT_LABEL[e]}</option>)}
            </Select>
          </Field>
          <Field label="CIBIL score" htmlFor="cibil"><Input id="cibil" type="number" inputMode="numeric" min={300} max={900} value={f.cibil as string} onChange={set("cibil")} placeholder="750" /></Field>
          <Field label="Age" htmlFor="age"><Input id="age" type="number" inputMode="numeric" min={18} max={100} value={f.age as string} onChange={set("age")} /></Field>
          <Field label="Existing credit cards" htmlFor="cards"><Input id="cards" type="number" inputMode="numeric" min={0} max={30} value={f.existingCards as string} onChange={set("existingCards")} /></Field>
          {canAssign && (
            <Field label="Assign to" htmlFor="assign">
              <Select id="assign" value={f.assignedToId as string} onChange={set("assignedToId")}>
                <option value="">Auto-assign (agent with the fewest leads)</option>
                {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </Field>
          )}
        </div>
      </Card>

      <Card className="p-5">
        <label className="flex cursor-pointer items-start gap-3">
          <input type="checkbox" checked={!!f.consent} onChange={set("consent")} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--primary)]" required />
          <span className="text-sm">
            <span className="font-medium">The customer has consented to calls and WhatsApp messages *</span>
            <span className="mt-1 flex items-center gap-1.5 text-xs text-fg-muted"><ShieldCheck className="h-3.5 w-3.5 text-success" aria-hidden /> Required under the DPDP Act 2023. The number is stored encrypted.</span>
          </span>
        </label>
        <Field label="How did the customer give consent? *" htmlFor="consent-source" hint="Saved on the lead as proof." className="mt-4">
          <Select id="consent-source" value={f.consentSource} onChange={set("consentSource")} required>
            <option value="">Select…</option>
            <option value="Verbal, on a call">Verbal, on a call</option>
            <option value="Walk-in / in person">Walk-in / in person</option>
            <option value="Referral asked us to call">Referral asked us to call</option>
            <option value="Website or online form">Website or online form</option>
            <option value="Facebook / Instagram lead form">Facebook / Instagram lead form</option>
            <option value="WhatsApp enquiry from customer">WhatsApp enquiry from customer</option>
          </Select>
        </Field>
      </Card>

      {error && (
        <div className="rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger" role="alert">
          {error.msg}
          {error.id && <> · <Link href={`/leads/${error.id}`} className="font-medium underline">Open lead</Link></>}
        </div>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" size="lg" disabled={pending} onClick={() => submit(true)()}>Save and add another</Button>
        <Button type="submit" size="lg" loading={pending}>Save lead</Button>
      </div>
    </form>
  );
}
