"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import Papa from "papaparse";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, RotateCcw, Upload } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/input";
import { Progress, Table } from "@/components/ui/misc";
import { cn } from "@/components/ui/cn";
import { formatNum } from "@/lib/format";
import { importChunk, type ImportRow } from "./actions";

const FIELDS = [
  { key: "name", label: "Naam", required: false, match: /^(full\s*)?name|naam|customer/i },
  { key: "phone", label: "Mobile *", required: true, match: /phone|mobile|number|contact|whatsapp|mob/i },
  { key: "city", label: "City", required: false, match: /city|location|shahar|district/i },
  { key: "income", label: "Monthly income", required: false, match: /income|salary|ctc|kamai/i },
  { key: "cibil", label: "CIBIL", required: false, match: /cibil|credit\s*score|score/i },
  { key: "employment", label: "Employment", required: false, match: /employ|job|occupation|profession|work/i },
  { key: "age", label: "Age", required: false, match: /^age|umar|dob/i },
  { key: "source", label: "Source", required: false, match: /source|campaign|channel/i },
] as const;
type FieldKey = (typeof FIELDS)[number]["key"];

const MAX_ROWS = 5000;
const CHUNK = 250;

function autoMap(headers: string[]): Record<FieldKey, string> {
  const used = new Set<string>();
  const map = {} as Record<FieldKey, string>;
  for (const f of FIELDS) {
    const h = headers.find((h) => !used.has(h) && f.match.test(h.trim()));
    map[f.key] = h ?? "";
    if (h) used.add(h);
  }
  return map;
}

function downloadSample() {
  const csv = "Name,Mobile,City,Monthly Income,CIBIL,Employment,Age,Source\nRahul Sharma,9876543210,Delhi,45000,760,Salaried,29,Facebook\nPriya Verma,+91 98123 45678,Lucknow,32000,720,Salaried,26,Website\nAmit Gupta,08765432109,Jaipur,60000,,Business,38,Referral\n";
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "leads-sample.csv";
  a.click();
  URL.revokeObjectURL(url);
}

type Summary = { created: number; duplicates: number[]; invalid: number[]; failed: string | null };

export function Importer({ agents, canAssign }: { agents: { id: string; name: string }[]; canAssign: boolean }) {
  const [file, setFile] = useState<string | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [data, setData] = useState<Record<string, string>[]>([]);
  const [map, setMap] = useState<Record<FieldKey, string>>({} as Record<FieldKey, string>);
  const [consent, setConsent] = useState(false);
  const [mode, setMode] = useState<"auto" | "agent" | "none">("auto");
  const [agentId, setAgentId] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setFile(null); setHeaders([]); setData([]); setSummary(null); setProgress(null); setConsent(false);
    if (inputRef.current) inputRef.current.value = "";
  };

  const load = (f: File) => {
    if (f.size > 5 * 1024 * 1024) return toast.error("File 5MB se badi hai");
    if (!/\.(csv|txt)$/i.test(f.name)) return toast.error("Sirf CSV file. Excel mein 'Save As → CSV' karein.");
    Papa.parse<Record<string, string>>(f, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (h) => h.trim(),
      complete: (res) => {
        const hs = (res.meta.fields ?? []).filter(Boolean);
        if (!hs.length || !res.data.length) return toast.error("File khaali hai ya header row nahi hai");
        if (res.data.length > MAX_ROWS) toast.warning(`Sirf pehli ${formatNum(MAX_ROWS)} rows import hongi`);
        setFile(f.name);
        setHeaders(hs);
        setData(res.data.slice(0, MAX_ROWS));
        setMap(autoMap(hs));
        setSummary(null);
      },
      error: () => toast.error("File padh nahi paaye"),
    });
  };

  const mapped = (r: Record<string, string>, i: number): ImportRow => {
    const o: ImportRow = { row: i + 2 };
    for (const f of FIELDS) {
      const col = map[f.key];
      (o as Record<string, unknown>)[f.key] = col ? String(r[col] ?? "").trim().slice(0, 190) : "";
    }
    return o;
  };

  const start = async () => {
    if (!map.phone) return toast.error("Mobile number wala column chunein");
    if (!consent) return toast.error("Consent confirm karein");
    if (mode === "agent" && canAssign && !agentId) return toast.error("Agent chunein");
    const rows = data.map(mapped);
    const total: Summary = { created: 0, duplicates: [], invalid: [], failed: null };
    setProgress(0);
    for (let i = 0; i < rows.length; i += CHUNK) {
      const res = await importChunk({ rows: rows.slice(i, i + CHUNK), mode: canAssign ? mode : "agent", agentId, consent: true });
      if (!res.ok) { total.failed = res.error; break; }
      total.created += res.data.created;
      total.duplicates.push(...res.data.duplicates);
      total.invalid.push(...res.data.invalid);
      setProgress(Math.min(rows.length, i + CHUNK));
    }
    setProgress(null);
    setSummary(total);
    if (total.failed) toast.error(total.failed);
    else toast.success(`${formatNum(total.created)} leads import ho gaye`);
  };

  // ---------- Summary ----------
  if (summary) {
    return (
      <Card className="animate-in p-6">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-success-soft text-success"><CheckCircle2 className="h-5 w-5" aria-hidden /></span>
          <div>
            <h2 className="text-lg font-semibold">Import poora hua</h2>
            <p className="text-sm text-fg-muted">{file}</p>
          </div>
        </div>
        <div className="mt-5 grid grid-cols-3 gap-3">
          <div className="rounded-xl bg-success-soft p-3"><p className="tnum text-2xl font-semibold text-success">{formatNum(summary.created)}</p><p className="text-xs text-fg-muted">Naye leads</p></div>
          <div className="rounded-xl bg-warning-soft p-3"><p className="tnum text-2xl font-semibold text-warning">{formatNum(summary.duplicates.length)}</p><p className="text-xs text-fg-muted">Duplicate (skip)</p></div>
          <div className="rounded-xl bg-danger-soft p-3"><p className="tnum text-2xl font-semibold text-danger">{formatNum(summary.invalid.length)}</p><p className="text-xs text-fg-muted">Galat number</p></div>
        </div>
        {summary.failed && <p className="mt-4 rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">Beech mein ruk gaya: {summary.failed}</p>}
        {summary.duplicates.length > 0 && (
          <p className="mt-4 text-sm text-fg-muted"><span className="font-medium text-fg">Duplicate rows:</span> <span className="tnum">{summary.duplicates.slice(0, 50).join(", ")}{summary.duplicates.length > 50 ? ` … +${summary.duplicates.length - 50}` : ""}</span></p>
        )}
        {summary.invalid.length > 0 && (
          <p className="mt-2 text-sm text-fg-muted"><span className="font-medium text-fg">Galat number wali rows:</span> <span className="tnum">{summary.invalid.slice(0, 50).join(", ")}{summary.invalid.length > 50 ? ` … +${summary.invalid.length - 50}` : ""}</span></p>
        )}
        <div className="mt-6 flex flex-wrap gap-2">
          <Link href="/leads?sort=newest" className={buttonClass("primary")}>Leads dekhein</Link>
          <Button variant="outline" onClick={reset}><RotateCcw className="h-4 w-4" aria-hidden /> Aur import karein</Button>
        </div>
      </Card>
    );
  }

  // ---------- Upload ----------
  if (!file) {
    return (
      <div className="space-y-4">
        <label
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) load(f); }}
          className={cn(
            "flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed bg-surface px-6 py-14 text-center transition-colors",
            drag ? "border-primary bg-primary-soft" : "border-border-strong hover:border-primary/60",
          )}
        >
          <span className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-primary-soft text-primary"><Upload className="h-6 w-6" aria-hidden /></span>
          <span className="font-medium">CSV file yahan chhodein ya click karein</span>
          <span className="mt-1 text-sm text-fg-muted">Max {formatNum(MAX_ROWS)} rows · 5MB. Excel se: File → Save As → CSV</span>
          <input ref={inputRef} type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) load(f); }} />
        </label>
        <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <FileSpreadsheet className="h-5 w-5 text-success" aria-hidden />
            <p className="text-sm">Format samajhne ke liye sample file download karein</p>
          </div>
          <Button variant="outline" size="sm" onClick={downloadSample}><Download className="h-4 w-4" aria-hidden /> Sample CSV</Button>
        </Card>
      </div>
    );
  }

  // ---------- Map + preview ----------
  const preview = data.slice(0, 5).map(mapped);
  const busy = progress !== null;
  return (
    <div className="animate-in space-y-4">
      <Card className="flex items-center justify-between gap-3 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <FileSpreadsheet className="h-5 w-5 shrink-0 text-success" aria-hidden />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{file}</p>
            <p className="tnum text-xs text-fg-muted">{formatNum(data.length)} rows · {headers.length} columns</p>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={reset} disabled={busy}>Badlein</Button>
      </Card>

      <Card className="p-5">
        <h2 className="text-[15px] font-semibold">Columns milayein</h2>
        <p className="mb-4 text-[13px] text-fg-muted">Humne apne aap match kiya hai. Galat ho to badal dein.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {FIELDS.map((f) => (
            <Field key={f.key} label={f.label} htmlFor={`map-${f.key}`}>
              <Select id={`map-${f.key}`} value={map[f.key] ?? ""} onChange={(e) => setMap((m) => ({ ...m, [f.key]: e.target.value }))} disabled={busy} aria-invalid={f.required && !map[f.key]}>
                <option value="">— Skip —</option>
                {headers.map((h) => <option key={h} value={h}>{h}</option>)}
              </Select>
            </Field>
          ))}
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="px-5 pt-5 pb-2"><h2 className="text-[15px] font-semibold">Preview (pehli 5 rows)</h2></div>
        <Table>
          <thead><tr><th>#</th>{FIELDS.map((f) => <th key={f.key}>{f.label.replace(" *", "")}</th>)}</tr></thead>
          <tbody>
            {preview.map((r) => (
              <tr key={r.row}>
                <td className="tnum text-fg-subtle">{r.row}</td>
                {FIELDS.map((f) => <td key={f.key} className="max-w-40 truncate">{(r as unknown as Record<string, string>)[f.key] || <span className="text-fg-subtle">—</span>}</td>)}
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      <Card className="space-y-4 p-5">
        {canAssign && (
          <fieldset>
            <legend className="mb-2 text-[13px] font-medium">Leads kisko milein?</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {([
                ["auto", "Auto (barabar baantein)", "Kam leads wale agent ko pehle"],
                ["agent", "Ek agent ko", "Sab leads ek hi agent ko"],
                ["none", "Unassigned", "Baad mein assign karenge"],
              ] as const).map(([v, t, d]) => (
                <label key={v} className={cn("cursor-pointer rounded-xl border p-3 transition-colors", mode === v ? "border-primary bg-primary-soft" : "border-border hover:bg-surface-2")}>
                  <input type="radio" name="mode" value={v} checked={mode === v} onChange={() => setMode(v)} className="sr-only" disabled={busy} />
                  <span className="block text-sm font-medium">{t}</span>
                  <span className="text-xs text-fg-muted">{d}</span>
                </label>
              ))}
            </div>
            {mode === "agent" && (
              <Select aria-label="Agent" className="mt-3 sm:w-72" value={agentId} onChange={(e) => setAgentId(e.target.value)} disabled={busy}>
                <option value="">Agent chunein…</option>
                {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            )}
          </fieldset>
        )}
        <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-surface-2 p-3">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--primary)]" disabled={busy} />
          <span className="text-sm">
            <span className="font-medium">Main confirm karta/karti hoon ki in sabhi customers ne call/WhatsApp ke liye consent diya hai.</span>
            <span className="mt-0.5 block text-xs text-fg-muted">DPDP Act 2023. Bina consent wale numbers import na karein.</span>
          </span>
        </label>
        {!map.phone && (
          <p className="flex items-center gap-2 text-sm text-warning"><AlertTriangle className="h-4 w-4" aria-hidden /> Mobile number ka column chunna zaroori hai</p>
        )}
        {busy && (
          <div className="space-y-1.5">
            <Progress value={progress ?? 0} max={data.length} />
            <p className="tnum text-xs text-fg-muted">{formatNum(progress ?? 0)} / {formatNum(data.length)} rows…</p>
          </div>
        )}
        <div className="flex justify-end">
          <Button size="lg" onClick={start} loading={busy} disabled={!map.phone || !consent}>
            {formatNum(data.length)} leads import karein
          </Button>
        </div>
      </Card>
    </div>
  );
}
