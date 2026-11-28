"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { LogOut, Monitor, Pencil, Plus, Smartphone, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { renderTemplate } from "@/lib/templates";
import { formatDate, relativeTime } from "@/lib/format";
import {
  changePasswordAction,
  deleteTemplateAction,
  logoutOtherSessionsAction,
  purgeLeadsAction,
  saveTemplateAction,
  updateAgencyAction,
  updateProfileAction,
} from "./actions";

type Res = { ok: true; message?: string } | { ok: false; error: string };
function notify(res: Res) {
  if (res.ok) toast.success(res.message);
  else toast.error(res.error);
  return res.ok;
}

export function ProfileForm({ name, phone }: { name: string; phone: string }) {
  const [pending, start] = useTransition();
  return (
    <form action={(fd) => start(async () => void notify(await updateProfileAction(fd)))} className="space-y-4">
      <Field label="Name" htmlFor="p-name"><Input id="p-name" name="name" defaultValue={name} required maxLength={80} /></Field>
      <Field label="Phone" htmlFor="p-phone"><Input id="p-phone" name="phone" defaultValue={phone} inputMode="tel" maxLength={20} /></Field>
      <div className="flex justify-end"><Button type="submit" loading={pending}>Save profile</Button></div>
    </form>
  );
}

export function PasswordForm() {
  const [pending, start] = useTransition();
  const [key, setKey] = useState(0);
  return (
    <form
      key={key}
      action={(fd) => start(async () => { if (notify(await changePasswordAction(fd))) setKey((k) => k + 1); })}
      className="space-y-4"
    >
      <Field label="Current password" htmlFor="pw-cur"><Input id="pw-cur" name="current" type="password" required autoComplete="current-password" /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="New password" htmlFor="pw-new" hint="At least 10 characters, with letters and numbers"><Input id="pw-new" name="next" type="password" required minLength={10} autoComplete="new-password" /></Field>
        <Field label="Confirm new password" htmlFor="pw-conf"><Input id="pw-conf" name="confirm" type="password" required autoComplete="new-password" /></Field>
      </div>
      <div className="flex justify-end"><Button type="submit" loading={pending}>Change password</Button></div>
    </form>
  );
}

type SessionRow = { id: string; current: boolean; ip: string | null; userAgent: string | null; createdAt: string; expiresAt: string };

function deviceName(ua: string | null) {
  if (!ua) return "Unknown device";
  const os = /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iPhone" : /Windows/i.test(ua) ? "Windows" : /Mac OS/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "Device";
  const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return `${br} · ${os}`;
}

export function SessionsCard({ sessions }: { sessions: SessionRow[] }) {
  const [pending, start] = useTransition();
  const others = sessions.filter((s) => !s.current).length;
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-xl border border-border">
        {sessions.map((s) => {
          const mobile = /Android|iPhone|iPad/i.test(s.userAgent ?? "");
          const Icon = mobile ? Smartphone : Monitor;
          return (
            <li key={s.id} className="flex items-center gap-3 px-4 py-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface-2 text-fg-muted"><Icon className="h-4 w-4" aria-hidden /></span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium">{deviceName(s.userAgent)} {s.current && <Badge tone="success">This device</Badge>}</p>
                <p className="truncate text-xs text-fg-subtle">IP {s.ip ?? "—"} · Signed in {relativeTime(s.createdAt)} · Expires {formatDate(s.expiresAt)}</p>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex justify-end">
        <Button
          variant="outline"
          disabled={others === 0}
          loading={pending}
          onClick={() => start(async () => void notify(await logoutOtherSessionsAction()))}
        >
          <LogOut className="h-4 w-4" /> Sign out {others} other {others === 1 ? "device" : "devices"}
        </Button>
      </div>
    </div>
  );
}

export function AgencyForm({ agencyName, defaultShare, aiLanguage }: { agencyName: string; defaultShare: string; aiLanguage: string }) {
  const [pending, start] = useTransition();
  return (
    <form action={(fd) => start(async () => void notify(await updateAgencyAction(fd)))} className="space-y-4">
      <Field label="Agency name" htmlFor="a-name"><Input id="a-name" name="agencyName" defaultValue={agencyName} required maxLength={60} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Default agent share (%)" htmlFor="a-share" hint="Used for new agents"><Input id="a-share" name="defaultShare" type="number" min={0} max={100} defaultValue={defaultShare} className="tnum" /></Field>
        <Field label="AI default language" htmlFor="a-lang">
          <Select id="a-lang" name="aiLanguage" defaultValue={aiLanguage}>
            <option value="English">English</option>
            <option value="Hinglish">Hinglish</option>
            <option value="Hindi">Hindi (Devanagari)</option>
          </Select>
        </Field>
      </div>
      <div className="flex justify-end"><Button type="submit" loading={pending}>Save settings</Button></div>
    </form>
  );
}

type Tpl = { id: string; name: string; body: string };
const SAMPLE = { name: "Rahul", card: "Millennia", bank: "HDFC Bank", link: "https://gromo.in/apply/…", agent: "Ravi" };
const PLACEHOLDERS = ["{name}", "{card}", "{bank}", "{link}", "{agent}"];

function TemplateEditor({ tpl, onDone }: { tpl?: Tpl; onDone: () => void }) {
  const [name, setName] = useState(tpl?.name ?? "");
  const [body, setBody] = useState(tpl?.body ?? "");
  const [pending, start] = useTransition();
  return (
    <form
      action={(fd) => start(async () => { if (notify(await saveTemplateAction(tpl?.id ?? null, fd))) onDone(); })}
      className="grid gap-4 rounded-xl border border-border bg-surface-2/50 p-4 lg:grid-cols-2"
    >
      <div className="space-y-3">
        <Field label="Template name" htmlFor="t-name"><Input id="t-name" name="name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} /></Field>
        <Field label="Message" htmlFor="t-body" hint={`${body.length}/1500`}>
          <Textarea id="t-body" name="body" value={body} onChange={(e) => setBody(e.target.value)} required rows={7} maxLength={1500} />
        </Field>
        <div className="flex flex-wrap gap-1.5">
          {PLACEHOLDERS.map((p) => (
            <button key={p} type="button" onClick={() => setBody((b) => b + p)} className="cursor-pointer rounded-lg border border-border bg-surface px-2.5 py-2 font-mono text-xs text-fg-muted hover:border-primary hover:text-primary">
              {p}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-col">
        <p className="mb-1.5 text-[13px] font-medium">Preview</p>
        <div className="flex-1 rounded-xl bg-[#e7ddd3] p-3 dark:bg-[#0b141a]">
          <div className="ml-auto max-w-[90%] rounded-xl rounded-tr-sm bg-[#d9fdd3] px-3 py-2 text-sm whitespace-pre-wrap text-[#111b21] shadow-sm dark:bg-[#005c4b] dark:text-[#e9edef]">
            {body ? renderTemplate(body, SAMPLE) : <span className="opacity-50">Your message preview appears here</span>}
          </div>
        </div>
        <div className="mt-3 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={pending}>Save template</Button>
        </div>
      </div>
    </form>
  );
}

export function TemplatesManager({ templates }: { templates: Tpl[] }) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-3">
      {templates.length === 0 && editing !== "new" && <EmptyState title="No templates yet" description="Add a template so agents can send messages faster." />}
      <ul className="space-y-3">
        {templates.map((t) =>
          editing === t.id ? (
            <li key={t.id}><TemplateEditor tpl={t} onDone={() => setEditing(null)} /></li>
          ) : (
            <li key={t.id} className="flex items-start gap-3 rounded-xl border border-border p-4">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{t.name}</p>
                <p className="mt-1 line-clamp-2 text-sm whitespace-pre-wrap text-fg-muted">{t.body}</p>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setEditing(t.id)} aria-label={`Edit ${t.name}`}><Pencil className="h-4 w-4" /></Button>
              <Button
                variant="ghost"
                size="icon"
                disabled={pending}
                onClick={() => { if (confirm(`Delete the template "${t.name}"?`)) start(async () => void notify(await deleteTemplateAction(t.id))); }}
                aria-label={`Delete ${t.name}`}
                className="hover:bg-danger-soft hover:text-danger"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ),
        )}
      </ul>
      {editing === "new" ? (
        <TemplateEditor onDone={() => setEditing(null)} />
      ) : (
        <Button variant="outline" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add template</Button>
      )}
    </div>
  );
}

export function PurgeForm() {
  const [pending, start] = useTransition();
  const [confirmText, setConfirmText] = useState("");
  const [key, setKey] = useState(0);
  return (
    <form
      key={key}
      action={(fd) =>
        start(async () => {
          const res = await purgeLeadsAction(fd);
          if (res.ok) {
            toast.success(`${res.data} ${res.data === 1 ? "lead" : "leads"} deleted`);
            setKey((k) => k + 1);
            setConfirmText("");
          } else toast.error(res.error);
        })
      }
      className="space-y-4"
    >
      <p className="text-sm text-fg-muted">
        This deletes all data (calls, notes, links) for leads that are <b>Not Interested</b> or <b>Rejected</b> and have not changed for the number of days below. Leads with an approved sale are kept. This cannot be undone.
      </p>
      <div className="grid gap-4 sm:grid-cols-[160px_1fr_auto] sm:items-end">
        <Field label="Older than (days)" htmlFor="pg-days"><Input id="pg-days" name="days" type="number" min={30} defaultValue={180} className="tnum" /></Field>
        <Field label='Type "DELETE" to confirm' htmlFor="pg-conf">
          <Input id="pg-conf" name="confirm" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" className="font-mono" />
        </Field>
        <Button type="submit" variant="danger" disabled={confirmText !== "DELETE"} loading={pending}><Trash2 className="h-4 w-4" /> Delete leads</Button>
      </div>
    </form>
  );
}
