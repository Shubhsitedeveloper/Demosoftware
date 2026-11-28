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
  { key: "reference", label: "GroMo reference / Application ID", hint: "Sabse pakka match", patterns: [/ref/, /application/, /app.?id/, /lead.?id/, /order/, /txn/, /^id$/] },
  { key: "phone", label: "Customer mobile", hint: "Reference na ho to isse match", patterns: [/mobile/, /phone/, /contact/, /number/, /msisdn/] },
  { key: "status", label: "Status", hint: "Approved / Rejected / Pending", patterns: [/status/, /stage/, /result/, /state/] },
  { key: "payout", label: "Payout amount", hint: "Optional — nahi to card ka commission", patterns: [/payout/, /earning/, /commission/, /amount/, /incentive/] },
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
    if (file.size > 5 * 1024 * 1024) return toast.error("File 5 MB se chhoti honi chahiye");
    setFileName(file.name);
    setPreview(null);
    setDone(null);
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim(),
      complete: (res) => {
        const hs = (res.meta.fields ?? []).filter(Boolean);
        if (!hs.length || !res.data.length) return toast.error("File mein data nahi mila. CSV format check karein.");
        setHeaders(hs);
        setData(res.data);
        setMap(autoDetect(hs));
      },
      error: () => toast.error("File padh nahi paaye"),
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
      toast.success(`${res.data.changed} sales update ho gayi`);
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
          <h2 className="text-lg font-semibold">Report apply ho gayi</h2>
          <p className="mt-1 text-sm text-fg-muted">
            {formatNum(done.matched)} rows match hui, {formatNum(done.changed)} sales ka status badla, {formatNum(done.unmatched)} rows match nahi hui.
          </p>
          <div className="mt-6 flex gap-2">
            <Link href="/sales" className={buttonClass("primary")}>Sales dekhein</Link>
            <Button variant="outline" onClick={reset}>Aur file upload karein</Button>
          </div>
        </CardBody>
      </Card>
    );

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="1. GroMo report chunein" description="GroMo partner app/dashboard se leads ya earnings report CSV mein download karke yahan daalein." />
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
            <span className="font-medium">{fileName || "CSV file yahan chhodein ya click karein"}</span>
            <span className="text-xs text-fg-subtle">{fileName ? `${formatNum(data.length)} rows mili` : ".csv · 5 MB tak · 5000 rows tak"}</span>
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          </label>
        </CardBody>
      </Card>

      {headers.length > 0 && (
        <Card className="animate-in">
          <CardHeader title="2. Columns milayein" description="Humne khud detect kiye hain. Galat ho to badal dein." />
          <CardBody className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FIELDS.map((f) => (
                <Field key={f.key} label={f.label} hint={f.hint} htmlFor={`map-${f.key}`}>
                  <Select id={`map-${f.key}`} value={map[f.key]} onChange={(e) => { setMap({ ...map, [f.key]: e.target.value }); setPreview(null); }}>
                    <option value="">— Nahi hai —</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </Select>
                </Field>
              ))}
            </div>
            {!canPreview && (
              <p className="flex items-center gap-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">
                <AlertTriangle className="h-4 w-4 shrink-0" /> Status column aur (reference ya mobile) mein se ek zaroori hai.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button onClick={doPreview} disabled={!canPreview} loading={pending && !preview}>Preview dekhein</Button>
              <Button variant="ghost" onClick={reset}><RefreshCw className="h-4 w-4" /> Dusri file</Button>
            </div>
          </CardBody>
        </Card>
      )}

      {preview && (
        <Card className="animate-in">
          <CardHeader
            title="3. Check karke apply karein"
            description="Apply karne par matched sales ka status aur earning update hoga."
            action={<Button onClick={doApply} loading={pending} disabled={!preview.matched.length}>Apply ({formatNum(preview.matched.length)})</Button>}
          />
          <CardBody className="space-y-5">
            <div className="grid grid-cols-3 gap-3">
              <Stat label="Total rows" value={formatNum(preview.total)} />
              <Stat label="Match hui" value={formatNum(preview.matched.length)} tone="success" />
              <Stat label="Match nahi hui" value={formatNum(preview.unmatched.length)} tone="danger" />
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
                {preview.matched.length > 200 && <p className="border-t border-border px-4 py-2 text-xs text-fg-subtle">Pehli 200 rows dikh rahi hain</p>}
              </div>
            )}
            {preview.unmatched.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-semibold text-danger">Match nahi hui rows</h3>
                <div className="overflow-hidden rounded-xl border border-border">
                  <Table>
                    <thead className="bg-surface-2"><tr><th>Row</th><th>Reference</th><th>Mobile</th><th>Status</th><th>Kyun</th></tr></thead>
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

      <Link href="/sales" className="inline-flex items-center gap-1.5 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="h-4 w-4" /> Sales par wapas</Link>
    </div>
  );
}
