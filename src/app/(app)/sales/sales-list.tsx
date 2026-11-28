"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Pencil, TriangleAlert } from "lucide-react";
import { SALE_STATUSES, SALE_STATUS_LABEL, SALE_STATUS_TONE, type SaleStatus } from "@/lib/constants";
import { formatDate, formatINR } from "@/lib/format";
import { computeAgentPayout } from "@/lib/sales-core";
import { Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, Table } from "@/components/ui/misc";
import { Dialog } from "@/components/ui/dialog";
import { updateSaleStatus } from "./actions";

export type SaleRowView = {
  id: string;
  leadId: string;
  leadName: string;
  city: string | null;
  card: string;
  bank: string;
  agent: string;
  /** Sale belongs to the person looking at it. */
  own: boolean;
  /** Share % of the sale's owner (0 for direct agency sales). */
  sharePercent: number;
  status: SaleStatus;
  earning: number;
  agentPayout: number;
  commission: number;
  reference: string | null;
  source: string;
  sentAt: string;
  decidedAt: string | null;
};

type Viewer = { role: "ADMIN" | "TEAM_LEADER" | "AGENT" };

const decided = (s: SaleStatus) => s === "APPROVED" || s === "REJECTED";

/** What this viewer may do with this sale (the server enforces the same rules). */
function rights(v: Viewer, s: SaleRowView) {
  const admin = v.role === "ADMIN";
  const manager = admin || v.role === "TEAM_LEADER";
  const canDecide = admin || (v.role === "TEAM_LEADER" && !s.own);
  const options = SALE_STATUSES.filter((o) => o === s.status || (canDecide ? true : !decided(o) && !decided(s.status)));
  return {
    admin,
    manager,
    canDecide,
    canEditEarning: canDecide,
    canEditReference: manager || !s.reference,
    options,
    locked: options.length === 1 && !(manager || !s.reference),
    why: !canDecide && decided(s.status)
      ? "Decided sales can only be changed by a team leader or the admin."
      : !canDecide
        ? s.own && manager
          ? "You cannot approve or reject your own sale. The admin or the GroMo report does that."
          : "Approval and rejection come from your team leader or the GroMo report."
        : null,
  };
}

export function SalesList({ rows, viewer }: { rows: SaleRowView[]; viewer: Viewer }) {
  const [editing, setEditing] = useState<SaleRowView | null>(null);
  const manager = viewer.role !== "AGENT";
  const money = (s: SaleRowView) => (manager ? s.earning : s.agentPayout);

  const updateButton = (s: SaleRowView) => {
    const r = rights(viewer, s);
    const quick = !decided(s.status) && s.status === "LINK_SENT" && !manager;
    return (
      <Button size="sm" variant={quick ? "primary" : "outline"} onClick={() => setEditing(s)} disabled={r.locked} title={r.locked ? (r.why ?? undefined) : undefined} aria-label={`Update sale for ${s.leadName}`}>
        {!quick && <Pencil className="h-3.5 w-3.5" aria-hidden />} {quick ? "Mark applied" : "Update"}
      </Button>
    );
  };

  const moneyCell = (s: SaleRowView) =>
    s.status === "APPROVED" ? (
      <>
        <span className="font-medium">{formatINR(money(s))}</span>
        <span className="block text-xs font-normal text-fg-muted">
          {manager
            ? s.sharePercent === 0 ? "agency direct sale" : `agent gets ${formatINR(s.agentPayout)}`
            : `${s.sharePercent}% of ${formatINR(s.earning)}`}
        </span>
      </>
    ) : (
      <span className="text-fg-subtle">—</span>
    );

  return (
    <>
      <div className="hidden md:block">
        <Table>
          <thead>
            <tr>
              <th scope="col">Customer</th>
              <th scope="col">Card</th>
              {manager && <th scope="col">Agent</th>}
              <th scope="col">Link sent</th>
              <th scope="col">Status</th>
              <th scope="col" className="text-right">{manager ? "GroMo payout" : "You earn"}</th>
              <th scope="col"><span className="sr-only">Update</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td>
                  <Link href={`/leads/${s.leadId}`} prefetch={false} className="inline-flex min-h-11 items-center font-medium text-fg hover:text-primary">{s.leadName}</Link>
                  <p className="text-xs text-fg-muted">
                    {s.city ?? "—"}
                    {s.reference && <> · Ref <span className="font-mono">{s.reference}</span></>}
                  </p>
                </td>
                <td>
                  <p className="text-fg">{s.card}</p>
                  <p className="text-xs text-fg-muted">{s.bank}</p>
                </td>
                {manager && (
                  <td>
                    <span className="flex items-center gap-2"><Avatar name={s.agent} className="h-6 w-6 text-[10px]" /> {s.agent}</span>
                  </td>
                )}
                <td className="tnum whitespace-nowrap text-fg-muted">{formatDate(s.sentAt)}</td>
                <td>
                  <Badge tone={SALE_STATUS_TONE[s.status]} dot>{SALE_STATUS_LABEL[s.status]}</Badge>
                  {(s.decidedAt || s.source === "REPORT") && (
                    <p className="tnum mt-1 text-xs whitespace-nowrap text-fg-muted">
                      {s.decidedAt && formatDate(s.decidedAt)}
                      {s.decidedAt && s.source === "REPORT" && " · "}
                      {s.source === "REPORT" && "GroMo report"}
                    </p>
                  )}
                </td>
                <td className="tnum text-right">{moneyCell(s)}</td>
                <td className="text-right">{updateButton(s)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>

      <ul className="divide-y divide-border md:hidden">
        {rows.map((s) => (
          <li key={s.id} className="space-y-3 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link href={`/leads/${s.leadId}`} prefetch={false} className="inline-flex min-h-11 items-center font-medium text-fg">{s.leadName}</Link>
                <p className="truncate text-xs text-fg-muted">{s.bank} {s.card}</p>
                <p className="truncate text-xs text-fg-muted">
                  Sent {formatDate(s.sentAt)}
                  {manager && <> · {s.agent}</>}
                </p>
                {/* Its own line, wrapping: the reference is what people compare with the GroMo app. */}
                {s.reference && <p className="text-xs break-all text-fg-muted">Ref <span className="font-mono">{s.reference}</span></p>}
              </div>
              <Badge tone={SALE_STATUS_TONE[s.status]} dot>{SALE_STATUS_LABEL[s.status]}</Badge>
            </div>
            <div className="flex items-end justify-between gap-3">
              <div className="tnum text-sm">{s.status === "APPROVED" ? moneyCell(s) : <span className="text-xs text-fg-muted">{s.status === "REJECTED" ? "No earning" : `Earns up to ${formatINR(manager ? s.commission : computeAgentPayout(s.commission, s.sharePercent))}`}</span>}</div>
              {updateButton(s)}
            </div>
          </li>
        ))}
      </ul>

      {editing && <UpdateSaleDialog key={editing.id} sale={editing} viewer={viewer} onClose={() => setEditing(null)} />}
    </>
  );
}

function UpdateSaleDialog({ sale, viewer, onClose }: { sale: SaleRowView; viewer: Viewer; onClose: () => void }) {
  const r = rights(viewer, sale);
  const [status, setStatus] = useState<SaleStatus>(sale.status === "LINK_SENT" && r.options.includes("APPLIED") ? "APPLIED" : sale.status);
  const [amount, setAmount] = useState(String(sale.earning || sale.commission));
  const [reference, setReference] = useState(sale.reference ?? "");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const earning = Math.max(0, Math.round(Number(amount) || 0));
  const amountChanged = earning !== sale.earning;
  const overCap = !r.admin && status === "APPROVED" && amountChanged && earning > sale.commission;
  const reversing = sale.status === "APPROVED" && status !== "APPROVED";

  const save = (confirmClawback = false) =>
    start(async () => {
      const res = await updateSaleStatus({
        saleId: sale.id,
        status,
        earning: r.canEditEarning && status === "APPROVED" && (amountChanged || sale.status !== "APPROVED") ? earning : undefined,
        reference: r.canEditReference && reference.trim() !== (sale.reference ?? "") ? reference.trim() : undefined,
        confirmClawback,
      });
      if (!res.ok) return void toast.error(res.error);
      if (!res.data.done) return setConfirm(res.data.needsConfirm);
      if (res.data.countedIn) toast.success(`Sale updated. Approved again, so it counts in ${res.data.countedIn} (its first approval) as before.`);
      else toast.success("Sale updated");
      onClose();
    });

  return (
    <Dialog
      open
      onClose={onClose}
      title="Update sale"
      description={`${sale.leadName} · ${sale.bank} ${sale.card}`}
      className="sm:max-w-md"
      footer={
        confirm ? (
          <>
            <Button variant="outline" onClick={() => setConfirm(null)} disabled={pending}>Go back</Button>
            <Button variant="danger" onClick={() => save(true)} loading={pending}>Change anyway</Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
            <Button onClick={() => save()} loading={pending} disabled={overCap}>Save</Button>
          </>
        )
      }
    >
      {confirm ? (
        <div className="flex gap-3 rounded-xl bg-warning-soft p-4 text-sm" role="alert">
          <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
          <p>{confirm} The earnings page will show the amount as overpaid.</p>
        </div>
      ) : (
        <div className="space-y-4">
          <Field label="Status" htmlFor="sale-status" hint={r.why ?? undefined}>
            <Select id="sale-status" value={status} onChange={(e) => setStatus(e.target.value as SaleStatus)} disabled={pending || r.options.length === 1}>
              {r.options.map((o) => <option key={o} value={o}>{SALE_STATUS_LABEL[o]}</option>)}
            </Select>
          </Field>

          <Field
            label="GroMo reference / application ID"
            htmlFor="sale-ref"
            hint={r.canEditReference ? "Shown in the GroMo app after the customer applies. It lets the GroMo report update this sale automatically." : "Ask your team leader to change the reference."}
          >
            <Input id="sale-ref" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} disabled={pending || !r.canEditReference} className="font-mono" autoComplete="off" placeholder="e.g. GRM10001" />
          </Field>

          {status === "APPROVED" && (
            r.canEditEarning ? (
              <Field
                label="GroMo payout (₹)"
                htmlFor="sale-earning"
                error={overCap ? `Cannot be more than this card's commission (${formatINR(sale.commission)}). Ask the admin to record a higher amount.` : null}
                hint={sale.sharePercent === 0 ? "Direct agency sale: the agency keeps the full amount." : `${sale.agent} gets ${formatINR(computeAgentPayout(earning, sale.sharePercent))} (${sale.sharePercent}% of ${formatINR(earning)}).`}
              >
                <Input id="sale-earning" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 7))} className="tnum" disabled={pending} />
              </Field>
            ) : (
              <p className="text-sm text-fg-muted">GroMo payout: <span className="tnum font-medium text-fg">{formatINR(sale.earning)}</span></p>
            )
          )}
          {reversing && (
            <p className="rounded-xl bg-warning-soft px-3 py-2 text-sm">This removes the {formatINR(sale.earning)} earning from {viewer.role === "AGENT" ? "your" : `${sale.agent}'s`} total. The amount and its approval month are remembered if you approve it again.</p>
          )}
        </div>
      )}
    </Dialog>
  );
}
