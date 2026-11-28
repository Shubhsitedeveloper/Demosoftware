"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { SALE_STATUS_LABEL, SALE_STATUS_TONE } from "@/lib/constants";
import { formatINR } from "@/lib/format";
import { createSaleFromRow, saleFromRowChoices, type CreateChoices } from "./create-actions";
import type { ReportOptions, ReportRow } from "./schema";

const NEW_LEAD = "__new__";

/** "Create sale from this row" for a report row that has no sale in the CRM. Admin only. */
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
  const [pending, start] = useTransition();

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
      setLeadId(only ? only.id : c.canCreateLead ? NEW_LEAD : "");
      setAgentId(only?.agentId && c.agents.some((a) => a.id === only.agentId) ? only.agentId : "");
    });
    return () => {
      live = false;
    };
    // the row and options are fixed for the life of this dialog (it is keyed by row)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const product = choices?.products.find((p) => p.id === productId);
  const ready = !!choices && !choices.existingSaleId && !!agentId && !!productId && !!leadId;

  const save = () =>
    start(async () => {
      const res = await createSaleFromRow(row, options, { agentId, productId, leadId: leadId === NEW_LEAD ? undefined : leadId });
      if (!res.ok) return void toast.error(res.error);
      toast.success(res.data.duplicate ? "This row's sale was already created" : res.data.leadCreated ? "Customer and sale created" : "Sale created");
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

          <Field label="Customer" htmlFor="cs-lead" hint={leadHint(choices)}>
            <Select id="cs-lead" value={leadId} onChange={(e) => setLeadId(e.target.value)} disabled={pending}>
              <option value="" disabled>Choose…</option>
              {choices.leads.map((l) => (
                <option key={l.id} value={l.id}>{l.name} · XXXXXX{l.phoneLast4} · {l.agent ?? "Unassigned"}</option>
              ))}
              {choices.canCreateLead && <option value={NEW_LEAD}>New customer from this row&apos;s mobile number</option>}
            </Select>
          </Field>

          <Field label="Card" htmlFor="cs-product" hint={choices.productId ? "Matched from the card name in the report." : "The card name in the report did not match one card. Choose it."}>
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
        </div>
      )}
    </Dialog>
  );
}

function leadHint(c: CreateChoices): string {
  if (c.leads.length && c.leads[0].exact) return "Found by the mobile number in the report.";
  if (c.leads.length) return "The report shows only the last 4 digits. Pick the right customer.";
  if (c.canCreateLead) return "Not in the CRM yet. A customer is created with this mobile number (no consent recorded).";
  return "No customer matches this row. Add the customer in Leads first.";
}

