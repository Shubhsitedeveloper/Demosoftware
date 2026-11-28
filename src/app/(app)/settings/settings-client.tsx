"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { LogOut, Monitor, Pencil, Plus, Search, Smartphone, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/dialog";
import { useConfirmItsYou } from "./confirm-its-you";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { renderTemplate } from "@/lib/templates";
import { plural, relativeTime } from "@/lib/format";
import {
  changePasswordAction,
  deleteTemplateAction,
  logoutOtherSessionsAction,
  signOutDeviceAction,
  eraseLeadAction,
  findCustomerAction,
  purgeLeadsAction,
  purgePreviewAction,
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

const SESSIONS_SHOWN = 5;

type SessionRow = { id: string; current: boolean; device: string; mobile: boolean; ip: string | null; createdAt: string; lastSeenAt: string };

/**
 * "Signed-in devices": every browser where this account is signed in, with its approximate IP,
 * so the owner can spot one that isn't theirs and sign it out on its own.
 */
export function SessionsCard({ sessions }: { sessions: SessionRow[] }) {
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [ask, setAsk] = useState<SessionRow | null>(null);
  const [showAll, setShowAll] = useState(false);
  const others = sessions.filter((s) => !s.current).length;
  // Current device first, then the most recently used. Long lists stay short until asked.
  const ordered = [...sessions].sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt.localeCompare(a.lastSeenAt));
  const visible = showAll ? ordered : ordered.slice(0, SESSIONS_SHOWN);
  const hidden = ordered.length - visible.length;
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-xl border border-border">
        {visible.map((s) => {
          const Icon = s.mobile ? Smartphone : Monitor;
          return (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface-2 text-fg-muted"><Icon className="h-4 w-4" aria-hidden /></span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">{s.device} {s.current && <Badge tone="success">This device</Badge>}</p>
                <p suppressHydrationWarning className="text-xs text-fg-subtle">
                  {s.ip ? `Near IP ${s.ip}` : "IP not known"} · Signed in {relativeTime(s.createdAt)} · Last used {relativeTime(s.lastSeenAt)}
                </p>
              </div>
              {!s.current && (
                <Button variant="outline" size="sm" loading={pending && busy === s.id} onClick={() => setAsk(s)} aria-label={`Sign out ${s.device}`}>
                  <LogOut className="h-3.5 w-3.5" aria-hidden /> Sign out
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {hidden > 0 && (
        <Button variant="ghost" className="w-full" onClick={() => setShowAll(true)}>
          Show {hidden} more {hidden === 1 ? "device" : "devices"}
        </Button>
      )}
      <p className="text-[13px] text-fg-muted">Don&apos;t recognise a device? Sign it out, then change your password.</p>
      <div className="flex justify-end">
        <Button
          variant="outline"
          disabled={others === 0}
          loading={pending && busy === "all"}
          onClick={() => { setBusy("all"); start(async () => void notify(await logoutOtherSessionsAction())); }}
        >
          <LogOut className="h-4 w-4" aria-hidden /> Sign out {others} other {others === 1 ? "device" : "devices"}
        </Button>
      </div>
      {ask && (
        <ConfirmDialog
          open
          title="Sign out this device?"
          description={`${ask.device}${ask.ip ? `, near IP ${ask.ip}` : ""} will need the password again to get in.`}
          confirmLabel="Sign out"
          onClose={() => setAsk(null)}
          onConfirm={() => {
            const row = ask;
            setAsk(null);
            setBusy(row.id);
            start(async () => void notify(await signOutDeviceAction(row.id)));
          }}
        />
      )}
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
            <button key={p} type="button" onClick={() => setBody((b) => b + p)} className="min-h-11 cursor-pointer rounded-lg border border-border bg-surface px-3 py-2 font-mono text-xs md:min-h-9 text-fg-muted hover:border-primary hover:text-primary">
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
  const [del, setDel] = useState<Tpl | null>(null);
  return (
    <div className="space-y-3">
      <ConfirmDialog
        open={!!del}
        onClose={() => setDel(null)}
        title="Delete this template?"
        description={del ? `"${del.name}" will no longer be offered to agents. Messages already sent are not affected.` : ""}
        confirmLabel="Delete template"
        danger
        loading={pending}
        onConfirm={() => del && start(async () => { await notify(await deleteTemplateAction(del.id)); setDel(null); })}
      />
      {templates.length === 0 && editing !== "new" && <EmptyState title="No templates yet" description="Add a template so agents can send messages faster." />}
      <ul className="space-y-3">
        {templates.map((t) =>
          editing === t.id ? (
            <li key={t.id}><TemplateEditor tpl={t} onDone={() => setEditing(null)} /></li>
          ) : (
            <li key={t.id} className="flex items-start gap-3 rounded-xl border border-border p-4">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{t.name}</p>
                <p className="mt-1 line-clamp-2 text-sm break-words text-fg-muted">{t.body.replace(/\s+/g, " ").trim()}</p>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setEditing(t.id)} aria-label={`Edit ${t.name}`}><Pencil className="h-4 w-4" /></Button>
              <Button
                variant="ghost"
                size="icon"
                disabled={pending}
                onClick={() => setDel(t)}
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

export function PurgeForm({ twoStep }: { twoStep: boolean }) {
  const [pending, start] = useTransition();
  const reauth = useConfirmItsYou(twoStep);
  const [days, setDays] = useState(180);
  const [preview, setPreview] = useState<{ count: number; dnc: number; days: number } | null>(null);
  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted">
        Deletes all data (calls, notes, links) for leads that are <b>Not Interested</b> or <b>Rejected</b> and have not changed for the number of days below. Leads with an approved sale are kept. Do-Not-Call numbers stay blocked.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Older than (days)" htmlFor="pg-days" className="w-40">
          <Input id="pg-days" type="number" min={30} max={3650} value={days} onChange={(e) => setDays(Number(e.target.value))} className="tnum" />
        </Field>
        <Button
          variant="outline"
          loading={pending && !preview}
          onClick={() =>
            start(async () => {
              const res = await purgePreviewAction(days);
              if (!res.ok) return void toast.error(res.error);
              if (res.data.count === 0) return void toast.info(`No leads are older than ${res.data.days} days. Nothing to delete.`);
              setPreview(res.data);
            })
          }
        >
          <Trash2 className="h-4 w-4" /> Review and delete
        </Button>
      </div>
      <ConfirmDialog
        open={!!preview}
        onClose={() => setPreview(null)}
        title={preview ? `Delete ${plural(preview.count, "lead")} permanently?` : ""}
        description={
          preview
            ? `${plural(preview.count, "lead")} not changed for ${preview.days} days will be deleted with their calls, notes and links. This cannot be undone.${preview.dnc ? ` ${plural(preview.dnc, "Do-Not-Call number")} will stay blocked.` : ""}`
            : ""
        }
        confirmLabel="Delete permanently"
        danger
        loading={pending}
        onConfirm={function purge() {
          if (!preview) return;
          start(async () => {
            const res = await purgeLeadsAction(preview.days);
            setPreview(null);
            if (reauth.needsConfirm(res, purge)) return;
            if (res.ok) toast.success(`${plural(res.data.count, "lead")} deleted`);
            else toast.error(res.error);
          });
        }}
      />
      {reauth.dialog}
    </div>
  );
}

type Found = { id: string; name: string; dnc: boolean; activities: number; sales: number; approvedSales: number };

export function EraseCustomer({ twoStep }: { twoStep: boolean }) {
  const [pending, start] = useTransition();
  const reauth = useConfirmItsYou(twoStep);
  const [phone, setPhone] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [block, setBlock] = useState(true);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [note, setNote] = useState("");
  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted">Enter the customer&apos;s full mobile number. Their lead, calls, notes and sales are deleted for good. This is recorded in the audit log without the name or number.</p>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setFound(null);
          setNote("");
          start(async () => {
            const res = await findCustomerAction(phone);
            if (!res.ok) return void setNote(res.error);
            if (!res.data.found) return void setNote(res.data.suppressed ? "No customer data is stored for this number. It is on the blocked list, so it cannot be added again." : "No customer with this number.");
            setFound(res.data);
          });
        }}
      >
        <Field label="Mobile number" htmlFor="er-phone" className="min-w-0 flex-1">
          <Input id="er-phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="off" maxLength={20} placeholder="10-digit number" className="tnum" required />
        </Field>
        <Button type="submit" variant="outline" loading={pending && !confirmOpen}><Search className="h-4 w-4" /> Find</Button>
      </form>
      <p className="text-sm text-fg-muted" role="status" aria-live="polite">{note}</p>
      {found && (
        <div className="space-y-3 rounded-xl border border-border p-4">
          <div>
            <p className="font-medium">{found.name}</p>
            <p className="text-[13px] text-fg-muted">{plural(found.activities, "call or note", "calls and notes")} · {plural(found.sales, "sale")}{found.dnc ? " · Do-Not-Call" : ""}</p>
          </div>
          {found.approvedSales > 0 && (
            <p className="rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-warning">
              This customer has {plural(found.approvedSales, "approved sale")}. Erasing removes them from earnings reports. Payouts already recorded do not change.
            </p>
          )}
          <label className="flex min-h-11 cursor-pointer items-start gap-2.5 text-sm">
            <input type="checkbox" checked={block || found.dnc} disabled={found.dnc} onChange={(e) => setBlock(e.target.checked)} className="mt-1 h-4 w-4 accent-[var(--primary)]" />
            <span>Never contact this number again<span className="block text-[13px] text-fg-muted">Keeps only a scrambled code of the number so it cannot be added or called again.</span></span>
          </label>
          <div className="flex justify-end"><Button variant="danger" onClick={() => setConfirmOpen(true)}><Trash2 className="h-4 w-4" /> Erase customer data</Button></div>
        </div>
      )}
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={found ? `Erase all data for ${found.name}?` : ""}
        description="The lead, calls, notes, links and sales are deleted permanently. This cannot be undone."
        confirmLabel="Erase permanently"
        danger
        loading={pending}
        onConfirm={function erase() {
          if (!found) return;
          start(async () => {
            const res = await eraseLeadAction(found.id, block);
            setConfirmOpen(false);
            if (reauth.needsConfirm(res, erase)) return;
            if (res.ok) {
              toast.success(res.message);
              setFound(null);
              setPhone("");
              setNote(res.data.blocked ? "Erased. The number is blocked from being added again." : "Erased.");
            } else toast.error(res.error);
          });
        }}
      />
      {reauth.dialog}
    </div>
  );
}
