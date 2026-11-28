"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, Briefcase, Gauge, IndianRupee, MapPin, MessageCircle, Pencil, Phone, ShieldCheck, Tag, User, UserRound } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge, ScoreBadge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Avatar } from "@/components/ui/misc";
import { EMPLOYMENT, EMPLOYMENT_LABEL, LEAD_STATUS_LABEL, LEAD_STATUS_TONE, type Employment, type LeadStatus } from "@/lib/constants";
import { formatINR, formatDate } from "@/lib/format";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { ConsentGate } from "./consent-gate";
import { reassignAction, toggleDncAction, updateProfileAction } from "./actions";

export type ProfileData = {
  id: string;
  name: string;
  phone: string;
  city: string | null;
  monthlyIncome: number | null;
  employment: string | null;
  cibil: number | null;
  age: number | null;
  existingCards: number | null;
  source: string | null;
  consent: boolean;
  consentAt: string | null;
  consentSource?: string | null;
  dnc: boolean;
  status: string;
  score: number | null;
  scoreLabel: string | null;
  assignedToId: string | null;
  assignedToName: string | null;
  createdAt: string;
};

export function CallButtons({ leadId, dnc, consent = true, size = "lg" }: { leadId: string; dnc: boolean; consent?: boolean; size?: "md" | "lg" }) {
  if (dnc)
    return (
      <p className="flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2.5 text-sm text-danger">
        <Ban className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Do-Not-Call: do not call or message this customer
      </p>
    );
  if (!consent) return <ConsentGate leadId={leadId} />;
  return (
    <div className="grid grid-cols-2 gap-2">
      <a href={`/api/leads/${leadId}/dial?via=tel`} className={buttonClass("success", size, "w-full")}>
        <Phone className="h-4 w-4" aria-hidden /> Call
      </a>
      <a href={`/api/leads/${leadId}/dial?via=wa`} target="_blank" rel="noopener noreferrer" className={buttonClass("outline", size, "w-full")}>
        <MessageCircle className="h-4 w-4 text-success" /> WhatsApp
      </a>
    </div>
  );
}

function Row({ icon: Icon, label, value }: { icon: typeof User; label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2">
      <Icon className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden />
      <span className="w-24 shrink-0 text-[13px] text-fg-muted">{label}</span>
      <span className="tnum min-w-0 flex-1 basis-32 text-sm font-medium break-words text-fg">{value ?? "—"}</span>
    </div>
  );
}

const numOrNull = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").replace(/[,\s₹]/g, "");
  return s === "" ? null : Number(s);
};

export function ProfileCard({ lead, agents, canManage, role }: { lead: ProfileData; agents: { id: string; name: string }[]; canManage: boolean; role: string }) {
  const router = useRouter();
  const [edit, setEdit] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmDnc, setConfirmDnc] = useState(false);
  const [consentTick, setConsentTick] = useState(lead.consent);

  function save(form: FormData) {
    setError(null);
    start(async () => {
      const r = await updateProfileAction(lead.id, {
        name: String(form.get("name") ?? ""),
        city: String(form.get("city") ?? "") || null,
        monthlyIncome: numOrNull(form.get("monthlyIncome")),
        employment: (String(form.get("employment") ?? "") || null) as Employment | null,
        cibil: numOrNull(form.get("cibil")),
        age: numOrNull(form.get("age")),
        existingCards: numOrNull(form.get("existingCards")),
        consent: form.get("consent") === "on",
        consentSource: String(form.get("consentSource") ?? "").trim() || null,
      });
      if (!r.ok) { setError(r.error); return; }
      toast.success(r.message);
      setEdit(false);
      router.refresh();
    });
  }

  function reassign(userId: string) {
    start(async () => {
      const r = await reassignAction(lead.id, userId || null);
      if (r.ok) { toast.success(r.message); router.refresh(); } else toast.error(r.error);
    });
  }

  function dnc(on: boolean) {
    start(async () => {
      const r = await toggleDncAction(lead.id, on);
      setConfirmDnc(false);
      if (r.ok) { toast.success(r.message); router.refresh(); } else toast.error(r.error);
    });
  }

  const st = lead.status as LeadStatus;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start gap-3 p-5 pb-4">
        <Avatar name={lead.name} className="h-11 w-11 text-sm" />
        <div className="min-w-0 flex-1 basis-32">
          <h1 className="text-lg font-semibold tracking-tight break-words">{lead.name}</h1>
          <p className="tnum text-sm text-fg-muted">{lead.phone}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone={LEAD_STATUS_TONE[st] ?? "neutral"}>{LEAD_STATUS_LABEL[st] ?? lead.status}</Badge>
            <ScoreBadge label={lead.scoreLabel} score={lead.score} />
            {lead.dnc && <Badge tone="danger">Do not call</Badge>}
          </div>
        </div>
        <Button size="icon" variant="ghost" onClick={() => { setConsentTick(lead.consent); setError(null); setEdit(true); }} aria-label="Edit profile"><Pencil className="h-4 w-4" /></Button>
      </div>
      <div className="px-5"><CallButtons leadId={lead.id} dnc={lead.dnc} consent={lead.consent} /></div>
      <div className="divide-y divide-border px-5 pt-3 pb-2">
        <Row icon={MapPin} label="City" value={lead.city} />
        <Row icon={IndianRupee} label="Income" value={lead.monthlyIncome != null ? `${formatINR(lead.monthlyIncome)}/mo` : null} />
        <Row icon={Briefcase} label="Employment" value={lead.employment ? EMPLOYMENT_LABEL[lead.employment as Employment] ?? lead.employment : null} />
        <Row icon={Gauge} label="CIBIL" value={lead.cibil} />
        <Row icon={UserRound} label="Age" value={lead.age} />
        <Row icon={Tag} label="Source" value={lead.source} />
        <Row icon={ShieldCheck} label="Consent" value={lead.consent ? <span className="text-success">Given{lead.consentAt ? ` · ${formatDate(lead.consentAt)}` : ""}{lead.consentSource ? ` · ${lead.consentSource}` : ""}</span> : <span className="text-warning">Not recorded</span>} />
      </div>
      <div className="space-y-3 border-t border-border bg-surface-2/50 px-5 py-4">
        {canManage ? (
          <Field label="Assigned agent" htmlFor="assign">
            <Select id="assign" defaultValue={lead.assignedToId ?? ""} onChange={(e) => reassign(e.target.value)} disabled={pending}>
              <option value="">— Unassigned —</option>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </Field>
        ) : role === "AGENT" ? null : (
          <p className="text-[13px] text-fg-muted">Agent: <span className="font-medium text-fg">{lead.assignedToName ?? "—"}</span></p>
        )}
        {(!lead.dnc || role !== "AGENT") && (
          <button
            type="button"
            disabled={pending}
            onClick={() => setConfirmDnc(true)}
            className="-mx-2 inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-danger hover:bg-danger-soft disabled:opacity-50"
          >
            <Ban className="h-3.5 w-3.5" aria-hidden /> {lead.dnc ? "Remove from Do-Not-Call" : "Add to Do-Not-Call"}
          </button>
        )}
        <p className="text-xs text-fg-subtle">Lead added: {formatDate(lead.createdAt, true)}</p>
      </div>

      <ConfirmDialog
        open={confirmDnc}
        onClose={() => setConfirmDnc(false)}
        onConfirm={() => dnc(!lead.dnc)}
        loading={pending}
        danger={!lead.dnc}
        title={lead.dnc ? "Remove from Do-Not-Call?" : "Add to Do-Not-Call?"}
        confirmLabel={lead.dnc ? "Remove" : "Add to Do-Not-Call"}
        description={lead.dnc
          ? "Only do this if the customer has asked to be contacted again. Calls and messages to this number will be allowed."
          : "Nobody in the agency will be able to call or message this number again, even if it is imported later. Any follow-up is cancelled."}
      />

      <Dialog
        open={edit}
        onClose={() => setEdit(false)}
        title="Edit profile"
        description="Accurate details improve card suggestions and the lead score"
      >
        <form action={save} className="grid grid-cols-2 gap-3">
          <Field label="Name" htmlFor="pf-name" className="col-span-2"><Input id="pf-name" name="name" defaultValue={lead.name} required /></Field>
          <Field label="City" htmlFor="pf-city"><Input id="pf-city" name="city" defaultValue={lead.city ?? ""} /></Field>
          <Field label="Monthly income (₹)" htmlFor="pf-inc"><Input id="pf-inc" name="monthlyIncome" inputMode="numeric" defaultValue={lead.monthlyIncome ?? ""} /></Field>
          <Field label="Employment" htmlFor="pf-emp">
            <Select id="pf-emp" name="employment" defaultValue={lead.employment ?? ""}>
              <option value="">—</option>
              {EMPLOYMENT.map((e) => <option key={e} value={e}>{EMPLOYMENT_LABEL[e]}</option>)}
            </Select>
          </Field>
          <Field label="CIBIL" htmlFor="pf-cibil"><Input id="pf-cibil" name="cibil" inputMode="numeric" defaultValue={lead.cibil ?? ""} /></Field>
          <Field label="Age" htmlFor="pf-age"><Input id="pf-age" name="age" inputMode="numeric" defaultValue={lead.age ?? ""} /></Field>
          <Field label="Existing cards" htmlFor="pf-ec"><Input id="pf-ec" name="existingCards" inputMode="numeric" defaultValue={lead.existingCards ?? ""} /></Field>
          <label className="col-span-2 flex items-start gap-2.5 rounded-xl border border-border p-3 text-[13px]">
            <input type="checkbox" name="consent" checked={consentTick} onChange={(e) => setConsentTick(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--primary)]" />
            <span>Customer has consented to calls, WhatsApp messages and use of their data (DPDP Act)</span>
          </label>
          {consentTick && (
            <Field label="How was consent given?" htmlFor="pf-cs" className="col-span-2" hint={lead.consent ? undefined : "Needed to record new consent"}>
              <Input id="pf-cs" name="consentSource" defaultValue={lead.consentSource ?? ""} maxLength={120} placeholder="e.g. Agreed on a call, enquiry form, referral" />
            </Field>
          )}
          {!consentTick && lead.consent && (
            <p className="col-span-2 rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-warning">Saving will withdraw consent: calls and messages to this customer will be locked.</p>
          )}
          {error && <p className="col-span-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{error}</p>}
          <div className="col-span-2 flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => setEdit(false)}>Cancel</Button>
            <Button type="submit" loading={pending}>Save profile</Button>
          </div>
        </form>
      </Dialog>
    </Card>
  );
}
