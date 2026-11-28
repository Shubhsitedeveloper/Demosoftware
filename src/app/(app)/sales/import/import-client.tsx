"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import Papa from "papaparse";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, Download, FileSpreadsheet, RefreshCw, Upload, AlertTriangle, ShieldAlert, Plus } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button, buttonClass } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, Stat } from "@/components/ui/misc";
import { SALE_STATUSES, SALE_STATUS_LABEL, SALE_STATUS_TONE, type SaleStatus } from "@/lib/constants";
import { detectReportColumns, type ReportField } from "@/lib/report-columns";
import { formatINR, formatNum, monthKey, monthLabel, plural } from "@/lib/format";
import { totalsGap, type Totals } from "@/lib/gromo-report";
import { applyReport, previewReport, type ApplyResult, type Preview, type ReportRow } from "./actions";
import { CreateSaleDialog } from "./create-sale-dialog";

const FIELDS: { key: ReportField; label: string; hint: string }[] = [
  { key: "reference", label: "GroMo reference / Application ID", hint: "Most reliable match" },
  { key: "phone", label: "Customer mobile", hint: "Used when there is no reference" },
  { key: "status", label: "Status", hint: "Approved / Rejected / Pending" },
  { key: "payout", label: "Payout amount", hint: "Optional. Empty keeps the current amount" },
  { key: "product", label: "Card / product name", hint: "Optional. Helps when a customer has 2 cards" },
  { key: "date", label: "Date", hint: "Optional. Used as the decision date" },
];
type FieldKey = ReportField;
type Choice = SaleStatus | "SKIP";

const BY_LABEL = { reference: "Reference", phone: "Mobile", last4: "Last 4 digits + card (check)" } as const;
const EARNING_FROM = { report: "from report", kept: "kept as is", restored: "amount before reversal", card: "card commission" } as const;

export function ReportImport() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [data, setData] = useState<Record<string, string>[]>([]);
  const [map, setMap] = useState<Record<FieldKey, string>>({ reference: "", phone: "", status: "", payout: "", product: "", date: "" });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<ApplyResult | null>(null);
  const [statusMap, setStatusMap] = useState<Record<string, Choice>>({});
  const [allowCorrections, setAllowCorrections] = useState(false);
  /** Unmatched rows the admin turned into sales in this session (row number → sale id). */
  const [created, setCreated] = useState<Record<number, string>>({});
  const [creating, setCreating] = useState<number | null>(null);
  const [pending, start] = useTransition();

  const onFile = (file: File) => {
    if (file.size > 5 * 1024 * 1024) return toast.error("File must be smaller than 5 MB");
    setFileName(file.name);
    setPreview(null);
    setDone(null);
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim(),
      complete: (res) => {
        const hs = (res.meta.fields ?? []).filter(Boolean);
        if (!hs.length || !res.data.length) return toast.error("No data found in the file. Check that it is a CSV.");
        setHeaders(hs);
        setData(res.data);
        setMap(detectReportColumns(hs));
        setStatusMap({});
        setAllowCorrections(false);
        setCreated({});
      },
      error: () => toast.error("Could not read the file"),
    });
  };

  const rows: ReportRow[] = useMemo(
    () =>
      data.map((r) => {
        const o: Record<string, string> = {};
        for (const f of FIELDS) o[f.key] = map[f.key] ? String(r[map[f.key]] ?? "").slice(0, 150) : "";
        return o as ReportRow;
      }),
    [data, map],
  );

  const canPreview = !!map.status && (!!map.reference || !!map.phone);
  const thisMonth = monthKey();

  const runPreview = (sm: Record<string, Choice>, allow: boolean) =>
    start(async () => {
      const res = await previewReport(rows, { statusMap: sm, allowCorrections: allow });
      if (!res.ok) return void toast.error(res.error);
      setPreview(res.data);
    });
  const doPreview = () => runPreview(statusMap, allowCorrections);

  const doApply = () =>
    start(async () => {
      if (!preview) return;
      const res = await applyReport(rows, { statusMap, allowCorrections }, preview.fingerprint);
      if (!res.ok) return void toast.error(res.error);
      setDone(res.data);
      const r = res.data;
      toast.success(`${plural(r.updated, "sale")} updated${r.recover > 0 ? `. ${formatINR(r.recover)} to recover from ${plural(r.recoverAgents, "agent")}` : ""}`);
    });

  const reset = () => {
    setHeaders([]);
    setData([]);
    setPreview(null);
    setDone(null);
    setFileName("");
    setStatusMap({});
    setAllowCorrections(false);
    setCreated({});
    if (fileRef.current) fileRef.current.value = "";
  };

  if (done)
    return (
      <Card className="animate-in">
        <CardBody className="flex flex-col items-center py-12 text-center">
          <span className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-success-soft text-success"><CheckCircle2 className="h-7 w-7" /></span>
          <h2 className="text-lg font-semibold">Report applied</h2>
          <p className="mt-1 text-sm text-fg-muted">
            {plural(done.updated, "sale")} updated, {formatNum(done.unchanged)} already up to date, {formatNum(done.held)} held back, {formatNum(done.unmatched)} not matched.
            {done.corrections > 0 && <> {plural(done.corrections, "decided sale")} corrected.</>}
            {done.recover > 0 && <> {formatINR(done.recover)} is now overpaid and to be recovered from {plural(done.recoverAgents, "agent")} (see Earnings).</>}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <Link href="/sales" className={buttonClass("primary")}>View sales</Link>
            <Button variant="outline" onClick={reset}>Upload another file</Button>
          </div>
        </CardBody>
      </Card>
    );

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="1. Choose the GroMo report" description="Download the leads or earnings report as a CSV from the GroMo partner app or dashboard, then add it here." />
        <CardBody>
          <label
            className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border-strong bg-surface-2/50 px-6 py-10 text-center transition-colors hover:border-primary hover:bg-primary-soft/40"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files[0];
              if (f) onFile(f);
            }}
          >
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-primary-soft text-primary">
              {fileName ? <FileSpreadsheet className="h-5 w-5" /> : <Upload className="h-5 w-5" />}
            </span>
            <span className="font-medium">{fileName || "Tap to choose a CSV file (or drop it here)"}</span>
            <span className="text-xs text-fg-subtle">{fileName ? `${formatNum(data.length)} rows found` : ".csv · up to 5 MB · up to 5,000 rows"}</span>
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          </label>
          <details className="mt-4 rounded-xl border border-border bg-surface-2/40 px-4 py-3 text-sm">
            <summary className="-my-3 cursor-pointer py-3 font-medium">Which columns does the file need?</summary>
            <ul className="mt-3 space-y-1.5 text-fg-muted">
              <li><span className="font-medium text-fg">Status</span> (required): Approved, Rejected, Pending, KYC Incomplete and similar.</li>
              <li><span className="font-medium text-fg">Application ID / reference</span> or <span className="font-medium text-fg">customer mobile</span> (one is required) to find the sale.</li>
              <li><span className="font-medium text-fg">Payout amount</span> (optional): &quot;2000&quot;, &quot;Rs. 2,000&quot; and &quot;₹2,000.00&quot; all work. Empty keeps the amount already saved.</li>
              <li><span className="font-medium text-fg">Card name</span> and <span className="font-medium text-fg">date</span> (optional, date as DD/MM/YYYY).</li>
            </ul>
            <p className="mt-3 text-fg-muted">Column names do not have to match exactly. You confirm them in step 2, and nothing changes until you press Apply in step 3.</p>
            {/* A file download from a route handler, not a page: a plain link is right here. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/sales/import/sample" className={buttonClass("outline", "sm", "mt-3")}>
              <Download className="h-3.5 w-3.5" aria-hidden /> Download sample file
            </a>
          </details>
        </CardBody>
      </Card>

      {headers.length > 0 && (
        <Card className="animate-in">
          <CardHeader title="2. Match the columns" description="We detected these automatically. Change any that look wrong." />
          <CardBody className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FIELDS.map((f) => (
                <Field key={f.key} label={f.label} hint={f.hint} htmlFor={`map-${f.key}`}>
                  <Select id={`map-${f.key}`} value={map[f.key]} onChange={(e) => { setMap({ ...map, [f.key]: e.target.value }); setPreview(null); }}>
                    <option value="">— Not in file —</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </Select>
                </Field>
              ))}
            </div>
            {!canPreview && (
              <p className="flex items-center gap-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">
                <AlertTriangle className="h-4 w-4 shrink-0" /> Map the status column and either the reference or the mobile column.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button onClick={doPreview} disabled={!canPreview} loading={pending && !preview}>Preview matches</Button>
              <Button variant="ghost" onClick={reset}><RefreshCw className="h-4 w-4" aria-hidden /> Choose another file</Button>
            </div>
          </CardBody>
        </Card>
      )}

      {preview && (
        <Card className="animate-in">
          <CardHeader
            title="3. Review and apply"
            description="Nothing has changed yet. Applying updates the status and earnings of the sales listed under Will update."
            action={<Button onClick={doApply} loading={pending} disabled={!preview.updates.length || preview.unknownStatuses.length > 0}>Apply {plural(preview.updates.length, "update")}</Button>}
          />
          <CardBody className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Will update" value={formatNum(preview.updates.length)} tone="success" />
              <Stat label="Already up to date" value={formatNum(preview.unchanged)} tone="info" />
              <Stat label="Held back" value={formatNum(preview.held.length)} tone="warning" />
              <Stat label="Not matched" value={formatNum(preview.unmatched.length)} tone="danger" />
            </div>

            <TotalsTable totals={preview.totals} />

            {preview.clawbacks.length > 0 && <ClawbackTable rows={preview.clawbacks} />}

            {preview.unknownStatuses.length > 0 && (
              <div className="rounded-xl border border-warning/40 bg-warning-soft/60 p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle className="h-4 w-4 text-warning" aria-hidden /> Statuses we do not recognise</h3>
                <p className="mt-1 text-sm text-fg-muted">We never guess when money is involved. Tell us what each one means, then preview again.</p>
                <ul className="mt-3 space-y-2">
                  {preview.unknownStatuses.map((u) => (
                    <li key={u.key} className="flex flex-wrap items-center justify-between gap-2">
                      <label htmlFor={`st-${u.key}`} className="min-w-0 text-sm"><span className="font-medium break-words">&quot;{u.text}&quot;</span> <span className="text-fg-muted">· {plural(u.rows, "row")}</span></label>
                      <Select id={`st-${u.key}`} className="w-full sm:w-48" value={statusMap[u.key] ?? ""} onChange={(e) => setStatusMap({ ...statusMap, [u.key]: e.target.value as Choice })}>
                        <option value="" disabled>Choose…</option>
                        {SALE_STATUSES.map((st) => <option key={st} value={st}>{SALE_STATUS_LABEL[st]}</option>)}
                        <option value="SKIP">Skip these rows</option>
                      </Select>
                    </li>
                  ))}
                </ul>
                <Button className="mt-3" size="sm" onClick={doPreview} loading={pending} disabled={preview.unknownStatuses.some((u) => !statusMap[u.key])}>Preview again</Button>
              </div>
            )}

            {(preview.held.length > 0 || allowCorrections) && (
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-4">
                <input
                  type="checkbox"
                  className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--primary)]"
                  checked={allowCorrections}
                  disabled={pending}
                  onChange={(e) => { setAllowCorrections(e.target.checked); runPreview(statusMap, e.target.checked); }}
                />
                <span className="text-sm">
                  <span className="flex items-center gap-1.5 font-medium"><ShieldAlert className="h-4 w-4 text-warning" aria-hidden /> Allow status corrections</span>
                  <span className="mt-0.5 block text-fg-muted">Lets this report change sales that are already Approved or Rejected in the CRM (for example Approved back to Pending). An approved sale that is reversed loses its earning. Leave this off unless GroMo really corrected a decision.</span>
                </span>
              </label>
            )}

            {preview.updates.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-semibold">Will update</h3>
                <div className="overflow-hidden rounded-xl border border-border">
                  <Table>
                    <thead className="bg-surface-2">
                      <tr><th scope="col">Row</th><th scope="col">Customer</th><th scope="col">Card</th><th scope="col">Agent</th><th scope="col">Status</th><th scope="col" className="text-right">GroMo payout</th><th scope="col">Matched by</th></tr>
                    </thead>
                    <tbody>
                      {preview.updates.slice(0, 200).map((m) => (
                        <tr key={m.saleId}>
                          <td className="tnum text-fg-subtle">{m.row}</td>
                          <td className="font-medium">{m.leadName}</td>
                          <td className="text-fg-muted">{m.card}</td>
                          <td className="text-fg-muted">{m.agent}</td>
                          <td className="whitespace-nowrap">
                            {m.from !== m.to && <span className="text-xs text-fg-muted">{SALE_STATUS_LABEL[m.from]} → </span>}
                            <Badge tone={SALE_STATUS_TONE[m.to]}>{SALE_STATUS_LABEL[m.to]}</Badge>
                            {m.correction && <Badge tone="warning" className="ml-1">Correction</Badge>}
                            {m.removes > 0 && <span className="tnum mt-0.5 block text-xs font-medium text-danger">−{formatINR(m.removes)} from {m.agent}&apos;s earnings</span>}
                          </td>
                          <td className="tnum text-right whitespace-nowrap">
                            {m.earning != null ? <>{formatINR(m.earning)} <span className="text-xs text-fg-muted">({m.earningFrom ? EARNING_FROM[m.earningFrom] : ""})</span></> : "—"}
                            {m.countsIn && m.countsIn !== thisMonth && <span className="block text-xs text-warning">Counts in {monthLabel(m.countsIn)}</span>}
                          </td>
                          <td><Badge tone={m.by === "reference" ? "success" : m.by === "phone" ? "info" : "warning"}>{BY_LABEL[m.by]}</Badge></td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                  {preview.updates.length > 200 && <p className="border-t border-border px-4 py-2 text-xs text-fg-muted">Showing the first 200 of {formatNum(preview.updates.length)} rows. All of them will be applied.</p>}
                </div>
              </div>
            )}

            {preview.held.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-semibold text-warning">Held back (not changed)</h3>
                <div className="overflow-hidden rounded-xl border border-border">
                  <Table>
                    <thead className="bg-surface-2"><tr><th scope="col">Row</th><th scope="col">Customer</th><th scope="col">Card</th><th scope="col">In CRM</th><th scope="col">In report</th><th scope="col">Why</th></tr></thead>
                    <tbody>
                      {preview.held.slice(0, 200).map((h) => (
                        <tr key={h.saleId}>
                          <td className="tnum text-fg-subtle">{h.row}</td>
                          <td className="font-medium">{h.leadName}</td>
                          <td className="text-fg-muted">{h.card}</td>
                          <td><Badge tone={SALE_STATUS_TONE[h.from]}>{SALE_STATUS_LABEL[h.from]}</Badge></td>
                          <td><Badge tone={SALE_STATUS_TONE[h.to]}>{SALE_STATUS_LABEL[h.to]}</Badge></td>
                          <td className="text-fg-muted">{h.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              </div>
            )}

            {preview.unmatched.length > 0 && (
              <div>
                <h3 className="mb-1 text-sm font-semibold text-danger">Not matched (not changed)</h3>
                <p className="mb-2 text-sm text-fg-muted">These rows have no sale in the CRM. Press Create sale to add one from the row.</p>
                {/* Phones: one card per row, so Create sale is always in view (no sideways scrolling). */}
                <ul className="space-y-2 sm:hidden" aria-label="Rows not matched">
                  {preview.unmatched.slice(0, 200).map((u) => (
                    <li key={u.row} className="rounded-xl border border-border p-3 text-sm">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium">Row {u.row}{u.status ? <span className="font-normal text-fg-muted"> · {u.status}</span> : null}</p>
                          <p className="mt-0.5 break-all text-fg-muted">
                            {u.reference ? <span className="font-mono text-xs">{u.reference}</span> : "No reference"}
                            {u.phoneLast4 ? <span className="tnum"> · XXXXXX{u.phoneLast4}</span> : null}
                          </p>
                        </div>
                        {created[u.row] && <Badge tone="success">Sale created</Badge>}
                      </div>
                      <p className="mt-1 text-fg-muted">{u.reason}</p>
                      {!created[u.row] && u.creatable && (
                        <Button className="mt-2 w-full" variant="outline" onClick={() => setCreating(u.row)} disabled={pending}>
                          <Plus className="h-4 w-4" aria-hidden /> Create sale
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
                <div className="hidden overflow-hidden rounded-xl border border-border sm:block">
                  <Table>
                    <thead className="bg-surface-2"><tr><th scope="col">Row</th><th scope="col">Reference</th><th scope="col">Mobile</th><th scope="col">Status in file</th><th scope="col">Reason</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
                    <tbody>
                      {preview.unmatched.slice(0, 200).map((u) => (
                        <tr key={u.row}>
                          <td className="tnum text-fg-subtle">{u.row}</td>
                          <td className="font-mono text-xs">{u.reference || "—"}</td>
                          <td className="tnum">{u.phoneLast4 ? `XXXXXX${u.phoneLast4}` : "—"}</td>
                          <td className="text-fg-muted">{u.status || "—"}</td>
                          <td className="text-fg-muted">{u.reason}</td>
                          <td className="text-right whitespace-nowrap">
                            {created[u.row] ? (
                              <Badge tone="success">Sale created</Badge>
                            ) : u.creatable ? (
                              <Button size="sm" variant="outline" onClick={() => setCreating(u.row)} disabled={pending}>
                                <Plus className="h-3.5 w-3.5" aria-hidden /> Create sale
                              </Button>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                  {preview.unmatched.length > 200 && <p className="border-t border-border px-4 py-2 text-xs text-fg-muted">Showing the first 200 of {formatNum(preview.unmatched.length)} rows.</p>}
                </div>
                {preview.unmatched.length > 200 && <p className="mt-2 text-xs text-fg-muted sm:hidden">Showing the first 200 of {formatNum(preview.unmatched.length)} rows.</p>}
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {creating != null && rows[creating - 2] && (
        <CreateSaleDialog
          key={creating}
          rowNumber={creating}
          row={rows[creating - 2]}
          options={{ statusMap }}
          onClose={() => setCreating(null)}
          onCreated={(saleId) => {
            setCreated((c) => ({ ...c, [creating]: saleId }));
            setCreating(null);
            // The new sale changes the totals and the matches: preview again so every figure is current.
            runPreview(statusMap, allowCorrections);
          }}
        />
      )}

      <Link href="/sales" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="h-4 w-4" aria-hidden /> Back to sales</Link>
    </div>
  );
}

const BUCKETS = [
  { key: "approved", label: "Approved" },
  { key: "pending", label: "Pending" },
  { key: "rejected", label: "Rejected" },
] as const;

/** Report totals next to the CRM's, so the admin sees the gap before applying. */
function TotalsTable({ totals }: { totals: Preview["totals"] }) {
  const gap = totalsGap(totals.report, totals.crmAfter);
  const cell = (t: Totals, b: (typeof BUCKETS)[number]["key"]) => (
    <>
      {formatNum(t[b].count)}
      {b === "approved" && <span className="block text-xs text-fg-muted">{formatINR(t[b].payout)}</span>}
    </>
  );
  const signed = (n: number, money = false) => (n === 0 ? "—" : `${n > 0 ? "+" : "−"}${money ? formatINR(Math.abs(n)) : formatNum(Math.abs(n))}`);
  return (
    <div>
      <h3 className="mb-1 text-sm font-semibold">Report vs CRM</h3>
      <p className="mb-2 text-sm text-fg-muted">Counts and GroMo payout (approvals only). The CRM columns cover the sales this report matched. A gap that remains after applying is usually rows with no sale in the CRM, or rows held back.</p>
      <div className="overflow-x-auto rounded-xl border border-border">
        <Table>
          <thead className="bg-surface-2">
            <tr>
              <th scope="col">Status</th>
              <th scope="col" className="text-right">In report</th>
              <th scope="col" className="text-right">No sale in CRM</th>
              <th scope="col" className="text-right">CRM now</th>
              <th scope="col" className="text-right">CRM after applying</th>
              <th scope="col" className="text-right">Gap left</th>
            </tr>
          </thead>
          <tbody className="tnum">
            {BUCKETS.map((b) => (
              <tr key={b.key}>
                <th scope="row" className="text-left font-medium">{b.label}</th>
                <td className="text-right">{cell(totals.report, b.key)}</td>
                <td className="text-right">{cell(totals.notInCrm, b.key)}</td>
                <td className="text-right">{cell(totals.crmNow, b.key)}</td>
                <td className="text-right">{cell(totals.crmAfter, b.key)}</td>
                <td className={`text-right ${gap[b.key].count || gap[b.key].payout ? "text-warning" : "text-fg-muted"}`}>
                  {signed(gap[b.key].count)}
                  {b.key === "approved" && gap[b.key].payout !== 0 && <span className="block text-xs">{signed(gap[b.key].payout, true)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </div>
  );
}

/** Agent share this report takes back, per agent, against the same net balance as the payout sheet. */
function ClawbackTable({ rows }: { rows: Preview["clawbacks"] }) {
  const recover = rows.reduce((n, r) => n + r.recover, 0);
  return (
    <div className="rounded-xl border border-danger/40 bg-danger-soft/40 p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle className="h-4 w-4 text-danger" aria-hidden /> Earnings taken back from agents</h3>
      <p className="mt-1 text-sm text-fg-muted">
        Applying reverses or lowers approved sales.{" "}
        {recover > 0
          ? <>Some of it was already paid: this report adds <span className="font-medium text-fg">{formatINR(recover)}</span> to what is overpaid on the payout sheet, to be recovered.</>
          : "It comes out of money not paid yet, so nothing new has to be recovered."}
      </p>
      <div className="mt-3 overflow-x-auto rounded-xl border border-border bg-surface">
        <Table>
          <thead className="bg-surface-2">
            <tr><th scope="col">Agent</th><th scope="col">From</th><th scope="col" className="text-right">Earnings change</th><th scope="col" className="text-right">Balance now</th><th scope="col" className="text-right">New to recover</th></tr>
          </thead>
          <tbody className="tnum">
            {rows.map((r) => (
              <tr key={r.agentId}>
                <td className="font-medium">{r.agent}</td>
                <td className="text-fg-muted">{r.months.map(monthLabel).join(", ")}</td>
                <td className="text-right font-medium whitespace-nowrap text-danger">
                  −{formatINR(r.removed)}
                  {r.added > 0 && <span className="block text-xs font-normal text-success">+{formatINR(r.added)} new approvals</span>}
                </td>
                <td className="text-right whitespace-nowrap text-fg-muted">
                  {r.balance > 0 ? `${formatINR(r.balance)} owed` : r.balance < 0 ? <span className="text-danger">{formatINR(-r.balance)} overpaid</span> : "Settled"}
                </td>
                <td className={`text-right ${r.recover > 0 ? "font-medium text-danger" : "text-fg-muted"}`}>{r.recover > 0 ? `−${formatINR(r.recover)}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </div>
  );
}
