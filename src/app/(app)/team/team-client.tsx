"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { KeyRound, Lock, MoreHorizontal, Pencil, Plus, Power, RefreshCw, Target as TargetIcon, Unlock, X, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Field, Input, Select } from "@/components/ui/input";
import { Avatar, Table } from "@/components/ui/misc";
import { ROLE_LABEL, ROLES, type Role } from "@/lib/constants";
import { formatINR, relativeTime } from "@/lib/format";
import {
  createUserAction,
  resetPasswordAction,
  setActiveAction,
  unlockAction,
  updateTargetAction,
  updateUserAction,
} from "./actions";

export type TeamRow = {
  id: string;
  name: string;
  email: string;
  role: Role;
  phone: string | null;
  gromoId: string | null;
  payoutShare: number;
  leaderId: string | null;
  leaderName: string | null;
  active: boolean;
  locked: boolean;
  lastLoginAt: string | null;
  approvals: number;
  earning: number;
  target: { callsPerDay: number; sales: number; earning: number } | null;
  canEditTarget: boolean;
};

type Leader = { id: string; name: string };

const roleTone = { ADMIN: "warning", TEAM_LEADER: "info", AGENT: "neutral" } as const;

function genPassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const arr = new Uint32Array(14);
  crypto.getRandomValues(arr);
  let p = Array.from(arr, (n) => chars[n % chars.length]).join("");
  // guarantee letters + digit + symbol
  p = p.slice(0, 11) + (arr[0] % 10) + "@" + p.slice(11, 12);
  return p;
}

function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-border bg-surface p-0 text-fg shadow-pop"
    >
      {open && (
        <div className="animate-in">
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <h2 className="text-base font-semibold">{title}</h2>
            <button onClick={onClose} className="grid h-10 w-10 cursor-pointer place-items-center rounded-lg text-fg-muted hover:bg-surface-2" aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="max-h-[75dvh] overflow-y-auto p-5">{children}</div>
        </div>
      )}
    </dialog>
  );
}

function UserForm({ row, leaders, onDone }: { row?: TeamRow; leaders: Leader[]; onDone: () => void }) {
  const [role, setRole] = useState<Role>(row?.role ?? "AGENT");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [pending, start] = useTransition();
  return (
    <form
      action={(fd) =>
        start(async () => {
          const res = row ? await updateUserAction(row.id, fd) : await createUserAction(fd);
          if (res.ok) {
            toast.success(res.message);
            onDone();
          } else toast.error(res.error);
        })
      }
      className="space-y-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="u-name"><Input id="u-name" name="name" required defaultValue={row?.name} maxLength={80} /></Field>
        <Field label="Email" htmlFor="u-email"><Input id="u-email" name="email" type="email" required defaultValue={row?.email} autoComplete="off" /></Field>
        <Field label="Role" htmlFor="u-role">
          <Select id="u-role" name="role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </Select>
        </Field>
        {role === "AGENT" ? (
          <Field label="Team leader" htmlFor="u-leader">
            <Select id="u-leader" name="leaderId" defaultValue={row?.leaderId ?? ""}>
              <option value="">None (reports to admin)</option>
              {leaders.filter((l) => l.id !== row?.id).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
        ) : <div className="hidden sm:block" />}
        <Field label="Payout share (%)" htmlFor="u-share" hint="Percentage of the GroMo payout that goes to the agent">
          <Input id="u-share" name="payoutShare" type="number" min={0} max={100} required defaultValue={row?.payoutShare ?? 70} className="tnum" />
        </Field>
        <Field label="GroMo partner ID" htmlFor="u-gromo"><Input id="u-gromo" name="gromoId" defaultValue={row?.gromoId ?? ""} maxLength={40} /></Field>
        <Field label="Phone (optional)" htmlFor="u-phone" className="sm:col-span-2"><Input id="u-phone" name="phone" inputMode="tel" defaultValue={row?.phone ?? ""} maxLength={20} /></Field>
      </div>
      {!row && (
        <Field label="Initial password" htmlFor="u-pw" hint="At least 10 characters, with letters and numbers. The user can change it later.">
          <div className="flex gap-2">
            <Input id="u-pw" name="password" type={showPw ? "text" : "password"} required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" className="font-mono" />
            <Button type="button" variant="outline" onClick={() => { setPassword(genPassword()); setShowPw(true); }} aria-label="Generate a strong password">
              <RefreshCw className="h-4 w-4" /> <span className="hidden sm:inline">Generate</span>
            </Button>
          </div>
          {showPw && password && (
            <button type="button" onClick={() => { navigator.clipboard?.writeText(password); toast.success("Password copied"); }} className="mt-2 inline-flex min-h-10 cursor-pointer items-center gap-1.5 text-xs font-medium text-primary">
              <Copy className="h-3.5 w-3.5" /> Copy password. It is shown only once, so share it with the user securely.
            </button>
          )}
        </Field>
      )}
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
        <Button type="submit" loading={pending}>{row ? "Save changes" : "Create user"}</Button>
      </div>
    </form>
  );
}

function ResetForm({ row, onDone }: { row: TeamRow; onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [pending, start] = useTransition();
  return (
    <form
      action={() =>
        start(async () => {
          const res = await resetPasswordAction(row.id, pw);
          if (res.ok) { toast.success(res.message); onDone(); } else toast.error(res.error);
        })
      }
      className="space-y-4"
    >
      <p className="text-sm text-fg-muted">Set a new password for {row.name}. They will be signed out on all devices.</p>
      <div className="flex gap-2">
        <Input value={pw} onChange={(e) => setPw(e.target.value)} required className="font-mono" aria-label="New password" autoComplete="new-password" />
        <Button type="button" variant="outline" onClick={() => setPw(genPassword())}><RefreshCw className="h-4 w-4" /> Generate</Button>
      </div>
      {pw && (
        <button type="button" onClick={() => { navigator.clipboard?.writeText(pw); toast.success("Password copied"); }} className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 text-xs font-medium text-primary">
          <Copy className="h-3.5 w-3.5" /> Copy password
        </button>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="danger" loading={pending}>Reset password</Button>
      </div>
    </form>
  );
}

function TargetForm({ row, onDone }: { row: TeamRow; onDone: () => void }) {
  const [pending, start] = useTransition();
  return (
    <form
      action={(fd) =>
        start(async () => {
          const res = await updateTargetAction(row.id, fd);
          if (res.ok) { toast.success(res.message); onDone(); } else toast.error(res.error);
        })
      }
      className="space-y-4"
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Calls per day" htmlFor="t-calls"><Input id="t-calls" name="callsPerDay" type="number" min={0} defaultValue={row.target?.callsPerDay ?? 60} className="tnum" /></Field>
        <Field label="Sales per month" htmlFor="t-sales"><Input id="t-sales" name="sales" type="number" min={0} defaultValue={row.target?.sales ?? 20} className="tnum" /></Field>
        <Field label="Earnings (₹)" htmlFor="t-earn"><Input id="t-earn" name="earning" type="number" min={0} step={500} defaultValue={row.target?.earning ?? 0} className="tnum" /></Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
        <Button type="submit" loading={pending}>Save target</Button>
      </div>
    </form>
  );
}

type ModalState =
  | { kind: "create" }
  | { kind: "edit" | "reset" | "target"; row: TeamRow }
  | null;

function RowMenu({ row, isAdmin, meId, onOpen }: { row: TeamRow; isAdmin: boolean; meId: string; onOpen: (m: ModalState) => void }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);
  const act = (fn: () => Promise<{ ok: boolean; message?: string; error?: string } & object>) =>
    start(async () => {
      setOpen(false);
      const r = (await fn()) as { ok: boolean; message?: string; error?: string };
      if (r.ok) toast.success(r.message); else toast.error(r.error);
    });
  const item = "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-surface-2";
  if (!isAdmin && !row.canEditTarget) return null;
  return (
    <div className="relative" ref={ref}>
      <Button variant="ghost" size="icon" onClick={() => setOpen((o) => !o)} aria-label={`Actions for ${row.name}`} aria-expanded={open} loading={pending}>
        {!pending && <MoreHorizontal className="h-4 w-4" />}
      </Button>
      {open && (
        <div className="animate-in absolute right-0 z-20 mt-1 w-52 rounded-xl border border-border bg-surface p-1 shadow-pop" role="menu">
          {row.canEditTarget && (
            <button className={item} role="menuitem" onClick={() => { setOpen(false); onOpen({ kind: "target", row }); }}><TargetIcon className="h-4 w-4" /> Set target</button>
          )}
          {isAdmin && (
            <>
              <button className={item} role="menuitem" onClick={() => { setOpen(false); onOpen({ kind: "edit", row }); }}><Pencil className="h-4 w-4" /> Edit user</button>
              <button className={item} role="menuitem" onClick={() => { setOpen(false); onOpen({ kind: "reset", row }); }}><KeyRound className="h-4 w-4" /> Reset password</button>
              {row.locked && <button className={item} role="menuitem" onClick={() => act(() => unlockAction(row.id))}><Unlock className="h-4 w-4" /> Unlock account</button>}
              {row.id !== meId && (
                <button
                  className={`${item} ${row.active ? "text-danger" : "text-success"}`}
                  role="menuitem"
                  onClick={() => {
                    if (row.active && !confirm(`Deactivate ${row.name}? They will no longer be able to sign in.`)) return;
                    act(() => setActiveAction(row.id, !row.active));
                  }}
                >
                  <Power className="h-4 w-4" /> {row.active ? "Deactivate user" : "Reactivate user"}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function TargetCell({ row }: { row: TeamRow }) {
  if (!row.target) return <span className="text-fg-subtle">Not set</span>;
  return (
    <span className="tnum text-fg-muted">
      <span className="font-medium text-fg">{row.approvals}</span>/{row.target.sales} sales · {row.target.callsPerDay} calls/day
    </span>
  );
}

export function TeamClient({ rows, leaders, isAdmin, meId }: { rows: TeamRow[]; leaders: Leader[]; isAdmin: boolean; meId: string }) {
  const [modal, setModal] = useState<ModalState>(null);
  const close = () => setModal(null);
  const title =
    modal?.kind === "create" ? "Add user" : modal?.kind === "edit" ? `Edit: ${modal.row.name}` : modal?.kind === "reset" ? "Reset password" : modal?.kind === "target" ? `Target: ${modal.row.name}` : "";

  const status = (r: TeamRow) =>
    !r.active ? <Badge tone="muted">Inactive</Badge> : r.locked ? <Badge tone="danger"><Lock className="h-3 w-3" /> Locked</Badge> : <Badge tone="success" dot>Active</Badge>;

  return (
    <>
      {isAdmin && (
        <div className="-mt-2 mb-4 flex justify-end">
          <Button onClick={() => setModal({ kind: "create" })}><Plus className="h-4 w-4" /> Add user</Button>
        </div>
      )}

      <Card className="hidden md:block">
        <Table>
          <thead>
            <tr>
              <th>Member</th>
              <th>Role</th>
              <th>Team leader</th>
              <th>This month</th>
              <th>Target</th>
              <th>Last login</th>
              <th>Status</th>
              <th className="w-12"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={r.active ? "" : "opacity-60"}>
                <td>
                  <div className="flex items-center gap-3">
                    <Avatar name={r.name} />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{r.name}{r.id === meId && <span className="ml-1.5 text-xs text-fg-subtle">(you)</span>}</p>
                      <p className="truncate text-xs text-fg-subtle">{r.email}</p>
                    </div>
                  </div>
                </td>
                <td><Badge tone={roleTone[r.role]}>{ROLE_LABEL[r.role]}</Badge></td>
                <td className="text-fg-muted">{r.leaderName ?? "—"}</td>
                <td className="tnum"><span className="font-medium">{r.approvals}</span> approvals<p className="text-xs text-fg-subtle">{formatINR(r.earning)} · {r.payoutShare}% share</p></td>
                <td className="text-xs"><TargetCell row={r} /></td>
                <td className="text-fg-muted">{r.lastLoginAt ? relativeTime(r.lastLoginAt) : "Never"}</td>
                <td>{status(r)}</td>
                <td><RowMenu row={r} isAdmin={isAdmin} meId={meId} onOpen={setModal} /></td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      <ul className="space-y-3 md:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <Card className={`p-4 ${r.active ? "" : "opacity-60"}`}>
              <div className="flex items-start gap-3">
                <Avatar name={r.name} className="h-10 w-10" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{r.name}{r.id === meId && <span className="ml-1.5 text-xs text-fg-subtle">(you)</span>}</p>
                  <p className="truncate text-xs text-fg-subtle">{r.email}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Badge tone={roleTone[r.role]}>{ROLE_LABEL[r.role]}</Badge>
                    {status(r)}
                  </div>
                </div>
                <RowMenu row={r} isAdmin={isAdmin} meId={meId} onOpen={setModal} />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-3 text-xs">
                <div><p className="text-fg-subtle">This month</p><p className="tnum font-medium">{r.approvals} approvals · {formatINR(r.earning)}</p></div>
                <div><p className="text-fg-subtle">Target</p><TargetCell row={r} /></div>
                <div><p className="text-fg-subtle">Team leader</p><p>{r.leaderName ?? "—"}</p></div>
                <div><p className="text-fg-subtle">Last login</p><p>{r.lastLoginAt ? relativeTime(r.lastLoginAt) : "Never"}</p></div>
              </div>
            </Card>
          </li>
        ))}
      </ul>

      <Modal open={!!modal} onClose={close} title={title}>
        {modal?.kind === "create" && <UserForm leaders={leaders} onDone={close} />}
        {modal?.kind === "edit" && <UserForm key={modal.row.id} row={modal.row} leaders={leaders} onDone={close} />}
        {modal?.kind === "reset" && <ResetForm row={modal.row} onDone={close} />}
        {modal?.kind === "target" && <TargetForm row={modal.row} onDone={close} />}
      </Modal>
    </>
  );
}
