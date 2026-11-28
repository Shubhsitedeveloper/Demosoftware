"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Search } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { SALE_STATUS_LABEL, SALE_STATUS_TONE } from "@/lib/constants";
import { formatINR } from "@/lib/format";
import { createSaleFromRow, saleFromRowChoices, searchCustomersForRow, type CreateChoices } from "./create-actions";
import type { ReportOptions, ReportRow } from "./schema";

const NEW_LEAD = "__new__";
type LeadChoice = CreateChoices["leads"][number];

/**
 * "Create sale from this row" for a report row that has no sale in the CRM. Admin only.
 * It always finishes: pick a matching customer, find one by name or last 4 digits, or
 * add a new customer with their full mobile number.
 */
export function CreateSaleDialog({ rowNumber, row, options, onClose, onCreated }: {
  rowNumber: number;
  row: ReportRow;
  options: ReportOptions;
  onClose: () => void;
  onCreated: (saleId: string) => void;
}) {
  const [choices, setChoices] = useState<CreateChoices | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agentId, setAgentId] = useState("");
  const [productId, setProductId] = useState("");
  const [leadId, setLeadId] = useState("");
  const [found, setFound] = useState<LeadChoice[]>([]);
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [assignLead, setAssignLead] = useState(true);
  const [pending, start] = useTransition();
  const [searching, startSearch] = useTransition();

  useEffect(() => {
    let live = true;
    saleFromRowChoices(row, options).then((res) => {
      if (!live) return;
      if (!res.ok) return setError(res.error);
      const c = res.data;
      setChoices(c);
      setProductId(c.productId ?? "");
      // One exact customer (or one possible one): start from them and their agent.
      const only = c.leads.length === 1 ? c.leads[0] : null;
      setLeadId(only ? only.id : c.rowHasFullPhone && c.canCreateLead ? NEW_LEAD : "");
      setAgentId(only?.agentId && c.agents.some((a) => a.id === only.agentId) ? only.agentId : "");
    });
    return () => {
      live = false;
    };
    // the row and options are fixed for the life of this dialog (it is keyed by row)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leads = [...(choices?.leads ?? []), ...found.filter((f) => !choices?.leads.some((l) => l.id === f.id))];
  const lead = leads.find((l) => l.id === leadId) ?? null;
  const agent = choices?.agents.find((a) => a.id === agentId) ?? null;
  const product = choices?.products.find((p) => p.id === productId);
  const isNew = leadId === NEW_LEAD;
  const phoneDigits = newPhone.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
  const phoneOk = !isNew || !!choices?.rowHasFullPhone || (/^[6-9]\d{9}$/.test(phoneDigits) && (!choices?.last4 || phoneDigits.endsWith(choices.last4)));
  /** The chosen customer belongs to someone else than the agent who is paid for this sale. */
  const otherOwner = !!lead && !!agent && !agent.direct && lead.agentId !== agent.id;
  /** One sale per customer and card: this customer already has one for the chosen card. */
  const cardTaken = !!lead && !!productId && lead.cards.includes(productId);
  const ready = !!choices && !choices.existingSaleId && !cardTaken && !!agentId && !!productId && !!leadId && phoneOk;

  const search = () => {
    const q = query.trim();
    if (q.length < 2) return;
    startSearch(async () => {
      const res = await searchCustomersForRow(row, options, q);
      if (!res.ok) return void toast.error(res.error);
      setFound(res.data);
      setSearched(q);
      if (res.data.length === 1) setLeadId(res.data[0].id);
    });
  };

  const save = () =>
    start(async () => {
      const res = await createSaleFromRow(row, options, {
        agentId,
        productId,
        leadId: isNew ? undefined : leadId,
        newLead: isNew ? { name: newName, phone: choices?.rowHasFullPhone ? undefined : phoneDigits } : undefined,
        assignLead: otherOwner && assignLead,
      });
      if (!res.ok) return void toast.error(res.error);
      toast.success(
        res.data.duplicate ? "This row's sale was already created"
        : res.data.leadCreated ? "Customer and sale created"
        : res.data.leadAssigned ? `Sale created and customer assigned to ${agent?.name ?? "the agent"}`
        : "Sale created",
      );
      onCreated(res.data.saleId);
    });

  return (
    <Dialog
      open
      onClose={onClose}
      title="Create sale from this row"
      description={`Row ${rowNumber}${choices?.reference ? ` · Ref ${choices.reference}` : ""}`}
      className="sm:max-w-md"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button onClick={save} loading={pending} disabled={!ready}>Create sale</Button>
        </>
      }
    >
      {error ? (
        <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{error}</p>
      ) : !choices ? (
        <p className="text-sm text-fg-muted" role="status">Loading…</p>
      ) : choices.existingSaleId ? (
        <p className="rounded-xl bg-info-soft px-3 py-2 text-sm" role="status">A sale with this reference is already in the CRM. Preview the report again to update it.</p>
      ) : (
        <div className="space-y-4">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            Recorded as <Badge tone={SALE_STATUS_TONE[choices.status]}>{SALE_STATUS_LABEL[choices.status]}</Badge>
            {choices.status === "APPROVED" && (
              <span className="tnum text-fg-muted">
                · GroMo payout {formatINR(choices.payout ?? product?.commission ?? 0)} {choices.payout == null && "(card commission)"}
              </span>
            )}
          </p>

          {!choices.rowHasFullPhone && (
            <Field
              label="Find the customer"
              htmlFor="cs-find"
              hint={choices.last4 ? `Name or last 4 digits. Only customers whose mobile ends in ${choices.last4} are shown.` : "Name or last 4 digits of the mobile number."}
            >
              <div className="flex gap-2">
                <Input
                  id="cs-find"
                  type="search"
                  value={query}
                  maxLength={60}
                  autoComplete="off"
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); search(); } }}
                  disabled={pending}
                />
                <Button type="button" variant="outline" onClick={search} loading={searching} disabled={pending || query.trim().length < 2} aria-label="Search customers">
                  <Search className="h-4 w-4" aria-hidden />
                </Button>
              </div>
            </Field>
          )}
          {!choices.rowHasFullPhone && searched != null && !searching && (
            <p className="-mt-2 text-xs font-medium text-fg-muted" role="status">
              {found.length ? `${found.length} found. Choose below.` : `No customer matches "${searched}". Add a new customer below.`}
            </p>
          )}

          <Field label="Customer" htmlFor="cs-lead" hint={leadHint(choices, leads.length)}>
            <Select id="cs-lead" value={leadId} onChange={(e) => setLeadId(e.target.value)} disabled={pending}>
              <option value="" disabled>Choose…</option>
              {leads.map((l) => (
                <option key={l.id} value={l.id}>{l.name} · XXXXXX{l.phoneLast4} · {l.agent ?? "Unassigned"}</option>
              ))}
              {choices.canCreateLead && (
                <option value={NEW_LEAD}>{choices.rowHasFullPhone ? "New customer (number from report)" : "New customer"}</option>
              )}
            </Select>
          </Field>

          {isNew && (
            <div className="space-y-3 rounded-xl border border-border bg-surface-2/50 p-3">
              <Field label="Customer name" htmlFor="cs-new-name" hint="Optional. Leave empty to use “GroMo customer” and the last 4 digits.">
                <Input id="cs-new-name" value={newName} maxLength={120} autoComplete="off" onChange={(e) => setNewName(e.target.value)} disabled={pending} />
              </Field>
              {!choices.rowHasFullPhone && (
                <Field
                  label="Full mobile number"
                  htmlFor="cs-new-phone"
                  hint={choices.last4 ? `10 digits, ending in ${choices.last4} as in the report.` : "10 digits."}
                  error={newPhone && !phoneOk ? (choices.last4 && /^[6-9]\d{9}$/.test(phoneDigits) ? `The report shows a number ending in ${choices.last4}.` : "Enter a valid 10-digit mobile number.") : null}
                >
                  <Input id="cs-new-phone" type="tel" inputMode="numeric" autoComplete="off" maxLength={16} value={newPhone} onChange={(e) => setNewPhone(e.target.value)} disabled={pending} />
                </Field>
              )}
            </div>
          )}

          <Field
            label="Card"
            htmlFor="cs-product"
            error={cardTaken ? "This customer already has a sale for this card without a GroMo reference. This row is probably that application: add the reference to that sale in Sales, then import the report again." : undefined}
            hint={choices.productId ? "Matched from the card name in the report." : "The card name in the report did not match one card. Choose it."}
          >
            <Select id="cs-product" value={productId} onChange={(e) => setProductId(e.target.value)} disabled={pending}>
              <option value="" disabled>Choose…</option>
              {choices.products.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </Select>
          </Field>

          <Field label="Agent who made the sale" htmlFor="cs-agent" hint="The agent is paid their share of this sale.">
            <Select id="cs-agent" value={agentId} onChange={(e) => setAgentId(e.target.value)} disabled={pending}>
              <option value="" disabled>Choose…</option>
              {choices.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </Field>

          {otherOwner && lead && agent && (
            <div className="rounded-xl bg-warning-soft px-3 py-2 text-sm" role="status">
              <p>{lead.agent ? `${lead.name} belongs to ${lead.agent}.` : `${lead.name} is not assigned to anyone.`} {agent.name} cannot open this customer unless it is assigned to them.</p>
              <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2">
                <input type="checkbox" className="h-4 w-4" checked={assignLead} onChange={(e) => setAssignLead(e.target.checked)} disabled={pending} />
                <span>Assign this customer (and their open applications) to {agent.name}</span>
              </label>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

function leadHint(c: CreateChoices, count: number): string {
  if (c.leads.length && c.leads[0].exact) return "Found by the mobile number in the report.";
  if (c.rowHasFullPhone) return "Not in the CRM yet. A customer is created with this mobile number (no consent recorded).";
  if (count) return c.last4 ? "The report shows only the last 4 digits. Pick the right customer, or add a new one." : "Pick the right customer, or add a new one.";
  return "No customer found yet. Search above, or add a new customer with their mobile number.";
}
