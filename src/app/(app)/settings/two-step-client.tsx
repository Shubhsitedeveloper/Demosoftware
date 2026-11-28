"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Check, Copy, Download, ExternalLink, KeyRound, ShieldCheck, ShieldOff } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, Input } from "@/components/ui/input";
import { formatDate, plural } from "@/lib/format";
import { confirmTwoStepAction, disableTwoStepAction, newRecoveryCodesAction, startTwoStepSetupAction } from "./actions";

type Props = {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesLeft: number;
  /** Admins: the date two-step sign-in becomes required (ISO), while it is off. */
  dueAt?: string | null;
  /** Called after "I have saved them" (the required-setup page uses it to open the app). */
  onFinished?: () => void;
};

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error("Could not copy. Select the text and copy it yourself.");
  }
}

function CopyButton({ text, what }: { text: string; what: string }) {
  return (
    <Button type="button" variant="outline" size="sm" onClick={() => void copy(text, what)}>
      <Copy className="h-3.5 w-3.5" aria-hidden /> Copy
    </Button>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = codes.join("\n");
  const download = () => {
    const url = URL.createObjectURL(new Blob([`Recovery codes (each works once)\n\n${text}\n`], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-3 rounded-xl border border-warning/40 bg-warning-soft/50 p-4">
      <p className="text-sm font-medium">Save these recovery codes now</p>
      <p className="text-sm text-fg-muted">If you lose your phone, each code lets you sign in once. They will not be shown again. Keep them somewhere safe, away from your phone.</p>
      <ul className="grid grid-cols-2 gap-2 font-mono text-sm tnum sm:grid-cols-4">
        {codes.map((c) => <li key={c} className="rounded-lg bg-surface px-2 py-1.5 text-center">{c}</li>)}
      </ul>
      <div className="flex flex-wrap justify-end gap-2">
        <CopyButton text={text} what="Recovery codes" />
        <Button type="button" variant="outline" size="sm" onClick={download}><Download className="h-3.5 w-3.5" aria-hidden /> Download</Button>
        <Button type="button" size="sm" onClick={onDone}><Check className="h-3.5 w-3.5" aria-hidden /> I have saved them</Button>
      </div>
    </div>
  );
}

function Setup({ onEnabled, dueAt }: { onEnabled: (codes: string[]) => void; dueAt?: string | null }) {
  const [setup, setSetup] = useState<{ secret: string; uri: string; qr: { size: number; path: string } } | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [pending, start] = useTransition();

  // Step 1 asks for the password, before any code exists: on one phone the user copies the code from
  // the app and comes back, so the code must be the last thing typed, before it changes.
  if (!setup) {
    return (
      <form
        className="space-y-3"
        action={() => start(async () => {
          const res = await startTwoStepSetupAction({ password });
          if (res.ok) setSetup(res.data);
          else toast.error(res.error);
        })}
      >
        <p className="text-sm text-fg-muted">Your admin account can see full phone numbers and export data. With two-step sign-in, a stolen password alone is not enough to get in.</p>
        {dueAt && (
          <p className="rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning" suppressHydrationWarning>
            Admin accounts need it from <b>{formatDate(dueAt)}</b>. It takes about 2 minutes with a free app on your phone.
          </p>
        )}
        <Field label="Your password" htmlFor="ts-setup-pw" hint="To confirm it's you before your sign-in changes">
          <Input id="ts-setup-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="max-w-72" />
        </Field>
        <div className="flex justify-end">
          <Button type="submit" loading={pending} disabled={!password}>
            <ShieldCheck className="h-4 w-4" aria-hidden /> Set up two-step sign-in
          </Button>
        </div>
      </form>
    );
  }

  const grouped = setup.secret.replace(/(.{4})/g, "$1 ").trim();
  return (
    <form
      className="space-y-4"
      action={() => start(async () => {
        const res = await confirmTwoStepAction({ password, code });
        if (res.ok) {
          toast.success(res.message);
          onEnabled(res.data);
        } else toast.error(res.error);
      })}
    >
      <ol className="list-decimal space-y-4 pl-5 text-sm">
        <li className="space-y-3">
          <p>Open an authenticator app (Google Authenticator, Microsoft Authenticator or similar) on your phone, tap <b>Add</b> and <b>Scan a QR code</b>, then point the camera at this code.</p>
          <svg
            role="img"
            aria-label="QR code for the authenticator app"
            viewBox={`0 0 ${setup.qr.size} ${setup.qr.size}`}
            shapeRendering="crispEdges"
            className="h-48 w-48 rounded-lg border border-border"
          >
            {/* Always dark on white, also in dark mode: phone cameras read it best that way. */}
            <rect width={setup.qr.size} height={setup.qr.size} fill="#fff" />
            <path d={setup.qr.path} fill="#000" />
          </svg>
          <p className="text-fg-muted">Can&apos;t scan it? Choose <b>Enter a setup key</b> in the app and type this key. Choose <b>Time based</b> if the app asks.</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded-lg bg-surface-2 px-3 py-2 font-mono text-[15px] tracking-wider break-all select-all">{grouped}</code>
            <CopyButton text={setup.secret} what="Setup key" />
          </div>
          {/* Setting up on the same phone (the QR code cannot be scanned from its own screen): Android
              and iOS open the authenticator app from an otpauth:// link. */}
          <p className="text-fg-muted">On this phone? Tap the button to add the account to your authenticator app.</p>
          <a href={setup.uri} className={buttonClass("outline", "md")}>
            <ExternalLink className="h-4 w-4" aria-hidden /> Open in authenticator app
          </a>
          <details className="text-fg-muted">
            <summary className="cursor-pointer py-3 text-[13px]">Or copy the setup link</summary>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 rounded-lg bg-surface-2 px-3 py-2 font-mono text-xs break-all select-all">{setup.uri}</code>
              <CopyButton text={setup.uri} what="Setup link" />
            </div>
          </details>
        </li>
        <li className="space-y-3">
          <Field label="Enter the 6-digit code the app shows" htmlFor="ts-code" hint="It changes every 30 seconds. Type the one shown now and tap Turn on.">
            <Input id="ts-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={7} required className="max-w-40 tnum tracking-widest" placeholder="123456" />
          </Field>
        </li>
      </ol>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => { setSetup(null); setCode(""); setPassword(""); }}>Cancel</Button>
        <Button type="submit" loading={pending} disabled={code.replace(/\s/g, "").length !== 6 || !password}>Turn on</Button>
      </div>
    </form>
  );
}

function Manage({ enabledAt, recoveryCodesLeft, onCodes, required }: { enabledAt: string | null; recoveryCodesLeft: number; onCodes: (codes: string[]) => void; required: boolean }) {
  const [mode, setMode] = useState<"idle" | "codes" | "off">("idle");
  const [code, setCode] = useState("");
  const [pending, start] = useTransition();
  const close = () => { setMode("idle"); setCode(""); };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="success">On</Badge>
        <span className="text-fg-muted" suppressHydrationWarning>Since {formatDate(enabledAt)} · {plural(recoveryCodesLeft, "recovery code")} left</span>
        {recoveryCodesLeft <= 2 && <Badge tone="warning">Make new recovery codes</Badge>}
      </div>

      {mode === "idle" && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => setMode("codes")}><KeyRound className="h-4 w-4" aria-hidden /> New recovery codes</Button>
          <Button variant="outline" onClick={() => setMode("off")}><ShieldOff className="h-4 w-4" aria-hidden /> Turn off</Button>
        </div>
      )}

      {mode === "codes" && (
        <form
          className="space-y-3 rounded-xl border border-border p-4"
          action={() => start(async () => {
            const res = await newRecoveryCodesAction(code);
            if (res.ok) { toast.success(res.message); close(); onCodes(res.data); } else toast.error(res.error);
          })}
        >
          <Field label="Code from your app" htmlFor="ts-rc" hint="Your old recovery codes stop working">
            <Input id="ts-rc" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" maxLength={20} required className="max-w-48 tnum tracking-widest" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
            <Button type="submit" loading={pending}>Make new codes</Button>
          </div>
        </form>
      )}

      {mode === "off" && (
        <form
          className="space-y-3 rounded-xl border border-border p-4"
          action={(fd) => start(async () => {
            const res = await disableTwoStepAction(fd);
            if (res.ok) { toast.success(res.message); close(); } else toast.error(res.error);
          })}
        >
          {required && <p className="text-sm text-fg-muted">Admin accounts need two-step sign-in, so you will be asked to set it up again straight away, for example on your new phone.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Password" htmlFor="ts-pw"><Input id="ts-pw" name="password" type="password" autoComplete="current-password" required /></Field>
            <Field label="Code from your app or a recovery code" htmlFor="ts-off-code"><Input id="ts-off-code" name="code" autoComplete="one-time-code" maxLength={20} required className="tnum tracking-widest" /></Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
            <Button type="submit" variant="danger" loading={pending}>Turn off two-step sign-in</Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function TwoStepCard({ enabled, enabledAt, recoveryCodesLeft, dueAt, onFinished, required = false }: Props & { required?: boolean }) {
  const [codes, setCodes] = useState<string[] | null>(null);
  if (codes) return <RecoveryCodes codes={codes} onDone={() => { setCodes(null); onFinished?.(); }} />;
  return enabled ? <Manage enabledAt={enabledAt} recoveryCodesLeft={recoveryCodesLeft} onCodes={setCodes} required={required} /> : <Setup onEnabled={setCodes} dueAt={dueAt} />;
}
