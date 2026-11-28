"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import Papa from "papaparse";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, FileSpreadsheet, RefreshCw, Upload, AlertTriangle } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button, buttonClass } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, Stat } from "@/components/ui/misc";
import { SALE_STATUS_LABEL, SALE_STATUS_TONE, type SaleStatus } from "@/lib/constants";
import { formatINR, formatNum } from "@/lib/format";
import { applyReport, previewReport, type Preview, type ReportRow } from "./actions";

const FIELDS = [
  { key: "reference", label: "GroMo reference / Application ID", hint: "Most reliable match", patterns: [/ref/, /application/, /app.?id/, /lead.?id/, /order/, /txn/, /^id$/] },
  { key: "phone", label: "Customer mobile", hint: "Used when there is no reference", patterns: [/mobile/, /phone/, /contact/, /number/, /msisdn/] },
  { key: "status", label: "Status", hint: "Approved / Rejected / Pending", patterns: [/status/, /stage/, /result/, /state/] },
  { key: "payout", label: "Payout amount", hint: "Optional. Defaults to the card commission", patterns: [/payout/, /earning/, /commission/, /amount/, /incentive/] },
  { key: "product", label: "Card / product name", hint: "Optional", patterns: [/product/, /card/, /offer/, /plan/, /scheme/] },
  { key: "date", label: "Date", hint: "Optional", patterns: [/date/, /time/, /updated/, /created/] },
] as const;
type FieldKey = (typeof FIELDS)[number]["key"];

function autoDetect(headers: string[]): Record<FieldKey, string> {
  const out = {} as Record<FieldKey, string>;
  const used = new Set<string>();
  for (const f of FIELDS) {
    const h = headers.find((h) => !used.has(h) && f.patterns.some((p) => p.test(h.toLowerCase())));
    out[f.key] = h ?? "";
    if (h) used.add(h);
  }
  return out;
}

export function ReportImport() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [data, setData] = useState<Record<string, string>[]>([]);
  const [map, setMap] = useState<Record<FieldKey, string>>({ reference: "", phone: "", status: "", payout: "", product: "", date: "" });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<{ matched: number; changed: number; unmatched: number } | null>(null);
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
        setMap(autoDetect(hs));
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

  const doPreview = () =>
    start(async () => {
      const res = await previewReport(rows);
      if (!res.ok) return void toast.error(res.error);
      setPreview(res.data);
    });

  const doApply = () =>
    start(async () => {
      const res = await applyReport(rows);
      if (!res.ok) return void toast.error(res.error);
      setDone(res.data);
      toast.success(`${res.data.changed} sales updated`);
    });

  const reset = () => {
    setHeaders([]);
    setData([]);
    setPreview(null);
    setDone(null);
    setFileName("");
    if (fileRef.current) fileRef.current.value = "";
  };

  if (done)
    return (
      <Card className="animate-in">
        <CardBody className="flex flex-col items-center py-12 text-center">
          <span className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-success-soft text-success"><CheckCircle2 className="h-7 w-7" /></span>
          <h2 className="text-lg font-semibold">Report applied</h2>
          <p className="mt-1 text-sm text-fg-muted">
            {formatNum(done.matched)} rows matched, {formatNum(done.changed)} sales updated, {formatNum(done.unmatched)} rows not matched.
          </p>
          <div className="mt-6 flex gap-2">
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
            <span className="font-medium">{fileName || "Drop a CSV file here or click to browse"}</span>
            <span className="text-xs text-fg-subtle">{fileName ? `${formatNum(data.length)} rows found` : ".csv · up to 5 MB · up to 5,000 rows"}</span>
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          </label>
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
            description="Applying updates the status and earnings of every matched sale."
            action={<Button onClick={doApply} loading={pending} disabled={!preview.matched.length}>Apply {formatNum(preview.matched.length)} updates</Button>}
          />
          <CardBody className="space-y-5">
            <div className="grid grid-cols-3 gap-3">
              <Stat label="Total rows" value={formatNum(preview.total)} />
              <Stat label="Matched" value={formatNum(preview.matched.length)} tone="success" />
              <Stat label="Not matched" value={formatNum(preview.unmatched.length)} tone="danger" />
            </div>
            {preview.matched.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-border">
                <Table>
                  <thead className="bg-surface-2">
                    <tr><th>Row</th><th>Customer</th><th>Card</th><th>Agent</th><th>Status</th><th className="text-right">Payout</th><th>Match</th></tr>
                  </thead>
                  <tbody>
                    {preview.matched.slice(0, 200).map((m) => (
                      <tr key={m.saleId}>
                        <td className="tnum text-fg-subtle">{m.row}</td>
                        <td className="font-medium">{m.leadName}</td>
                        <td className="text-fg-muted">{m.card}</td>
                        <td className="text-fg-muted">{m.agent}</td>
                        <td className="whitespace-nowrap">
                          <span className="text-xs text-fg-subtle">{SALE_STATUS_LABEL[m.from as SaleStatus] ?? m.from} → </span>
                          <Badge tone={SALE_STATUS_TONE[m.to]}>{SALE_STATUS_LABEL[m.to]}</Badge>
                        </td>
                        <td className="tnum text-right">{m.earning != null ? formatINR(m.earning) : "—"}</td>
                        <td><Badge tone={m.by === "reference" ? "success" : "info"}>{m.by === "reference" ? "Reference" : "Mobile"}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                {preview.matched.length > 200 && <p className="border-t border-border px-4 py-2 text-xs text-fg-subtle">Showing the first 200 rows</p>}
              </div>
            )}
            {preview.unmatched.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-semibold text-danger">Rows not matched</h3>
                <div className="overflow-hidden rounded-xl border border-border">
                  <Table>
                    <thead className="bg-surface-2"><tr><th>Row</th><th>Reference</th><th>Mobile</th><th>Status</th><th>Reason</th></tr></thead>
                    <tbody>
                      {preview.unmatched.slice(0, 200).map((u) => (
                        <tr key={u.row}>
                          <td className="tnum text-fg-subtle">{u.row}</td>
                          <td className="font-mono text-xs">{u.reference || "—"}</td>
                          <td className="tnum">{u.phoneLast4 ? `XXXXXX${u.phoneLast4}` : "—"}</td>
                          <td className="text-fg-muted">{u.status || "—"}</td>
                          <td className="text-fg-muted">{u.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              </div>
            )}
          </CardBody>
        </Card>
      )}

      <Link href="/sales" className="inline-flex items-center gap-1.5 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="h-4 w-4" aria-hidden /> Back to sales</Link>
    </div>
  );
}
