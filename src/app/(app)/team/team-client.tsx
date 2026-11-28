"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { KeyRound, MoreHorizontal, Pencil, Plus, Power, RefreshCw, ShieldOff, Target as TargetIcon, Copy } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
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
  resetTwoStepAction,
  setActiveAction,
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
  openLeads: number;
  lastLoginAt: string | null;
  /** Still on the temporary password an admin set. */
  mustChangePassword: boolean;
  twoStep: boolean;
  approvals: number;
  earning: number;
  target: { callsPerDay: number; sales: number; earning: number; carried?: boolean } | null;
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

/**
 * "Confirm it's you": the signed-in admin's own password, plus a code when they use two-step
 * sign-in. Asked before changing anyone's sign-in details (password, two-step, email) and
 * before giving or taking away admin rights (add, promote, demote, deactivate, reactivate an admin).
 * Field names authPassword / authCode are read by the server actions.
 */
function ConfirmItsYou({ meTwoStep }: { meTwoStep: boolean }) {
  return (
    <fieldset className="space-y-3 rounded-xl border border-border p-4">
      <legend className="px-1 text-sm font-medium">Confirm it&apos;s you</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Your password" htmlFor="auth-pw">
          <Input id="auth-pw" name="authPassword" type="password" required autoComplete="current-password" />
        </Field>
        {meTwoStep && (
          <Field label="Code from your app" htmlFor="auth-code" hint="Or one of your recovery codes">
            <Input id="auth-code" name="authCode" required inputMode="numeric" autoComplete="one-time-code" maxLength={20} className="tnum tracking-widest" />
          </Field>
        )}
      </div>
    </fieldset>
  );
}

function reauthFrom(fd: FormData) {
  return { password: String(fd.get("authPassword") ?? ""), code: String(fd.get("authCode") ?? "") || undefined };
}

function UserForm({ row, leaders, meTwoStep, onDone }: { row?: TeamRow; leaders: Leader[]; meTwoStep: boolean; onDone: () => void }) {
  const [role, setRole] = useState<Role>(row?.role ?? "AGENT");
  const [email, setEmail] = useState(row?.email ?? "");
  const emailChanged = !!row && email.trim().toLowerCase() !== row.email.toLowerCase();
  // Giving or taking away admin rights needs the admin's own password (see team/actions.ts).
  const adminChange = row ? (row.role === "ADMIN") !== (role === "ADMIN") : role === "ADMIN";
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [pending, start] = useTransition();
  return (
    <Dialog
      open
      onClose={onDone}
      title={row ? `Edit: ${row.name}` : "Add user"}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
          <Button type="submit" form="user-form" loading={pending}>{row ? "Save changes" : "Create user"}</Button>
        </>
      }
    >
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
      id="user-form"
      className="space-y-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="u-name"><Input id="u-name" name="name" required defaultValue={row?.name} maxLength={80} /></Field>
        <Field label="Email" htmlFor="u-email"><Input id="u-email" name="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" /></Field>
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
      {emailChanged && <p className="text-sm text-fg-muted">{row.name} will sign in with the new email and is signed out on all devices.</p>}
      {adminChange && (
        <p className="text-sm text-fg-muted">
          {role === "ADMIN"
            ? "Admins can see every phone number, export data and manage the team. All admins are told when an admin is added, and the new admin must turn on two-step sign-in within 7 days."
            : `${row?.name ?? "This user"} will lose admin rights and is signed out on all devices. All admins are told.`}
        </p>
      )}
      {(emailChanged || adminChange) && <ConfirmItsYou meTwoStep={meTwoStep} />}
      {!row && (
        <Field label="Initial password" htmlFor="u-pw" hint="At least 10 characters, with letters and numbers. The user must choose their own password when they first sign in.">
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
    </form>
    </Dialog>
  );
}

function ResetForm({ row, meTwoStep, onDone }: { row: TeamRow; meTwoStep: boolean; onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [pending, start] = useTransition();
  return (
    <Dialog
      open
      onClose={onDone}
      title="Reset password"
      description={`Set a temporary password for ${row.name}. They will be signed out on all devices and asked to choose their own password when they next sign in.`}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
          <Button type="submit" form="reset-form" variant="danger" loading={pending}>Reset password</Button>
        </>
      }
    >
    <form
      id="reset-form"
      action={(fd) =>
        start(async () => {
          const res = await resetPasswordAction(row.id, pw, reauthFrom(fd));
          if (res.ok) { toast.success(res.message); onDone(); } else toast.error(res.error);
        })
      }
      className="space-y-4"
    >
      <div className="flex gap-2">
        <Input value={pw} onChange={(e) => setPw(e.target.value)} required className="font-mono" aria-label="New password" autoComplete="new-password" />
        <Button type="button" variant="outline" onClick={() => setPw(genPassword())}><RefreshCw className="h-4 w-4" /> Generate</Button>
      </div>
      {pw && (
        <button type="button" onClick={() => { navigator.clipboard?.writeText(pw); toast.success("Password copied"); }} className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 text-xs font-medium text-primary">
          <Copy className="h-3.5 w-3.5" /> Copy password
        </button>
      )}
      <ConfirmItsYou meTwoStep={meTwoStep} />
    </form>
    </Dialog>
  );
}

/** For a colleague who lost both their phone and their recovery codes. */
function TwoStepOffDialog({ row, meTwoStep, onDone }: { row: TeamRow; meTwoStep: boolean; onDone: () => void }) {
  const [pending, start] = useTransition();
  return (
    <Dialog
      open
      onClose={onDone}
      className="sm:max-w-md"
      title="Turn off two-step sign-in?"
      description={`${row.name} is signed out on all devices${row.role === "ADMIN" ? " and must set up two-step sign-in again, on their new phone, when they next sign in" : " and will sign in with only their password"}. Do this only after confirming with them in person or on a call that they lost their phone and recovery codes.`}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onDone} disabled={pending} data-autofocus>Cancel</Button>
          <Button type="submit" form="twostep-off-form" variant="danger" loading={pending}>Turn off</Button>
        </>
      }
    >
      <form
        id="twostep-off-form"
        action={(fd) =>
          start(async () => {
            const res = await resetTwoStepAction(row.id, reauthFrom(fd));
            if (res.ok) { toast.success(res.message); onDone(); } else toast.error(res.error);
          })
        }
      >
        <ConfirmItsYou meTwoStep={meTwoStep} />
      </form>
    </Dialog>
  );
}

function TargetForm({ row, onDone }: { row: TeamRow; onDone: () => void }) {
  const [pending, start] = useTransition();
  return (
    <Dialog
      open
      onClose={onDone}
      title={`Target: ${row.name}`}
      description="Targets stay the same every month until you change them."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
          <Button type="submit" form="target-form" loading={pending}>Save target</Button>
        </>
      }
    >
    <form
      id="target-form"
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
    </form>
    </Dialog>
  );
}

function DeactivateDialog({ row, rows, meTwoStep, onDone }: { row: TeamRow; rows: TeamRow[]; meTwoStep: boolean; onDone: () => void }) {
  const [to, setTo] = useState("");
  const [pending, start] = useTransition();
  const others = rows.filter((r) => r.active && r.id !== row.id && r.role !== "ADMIN");
  const n = row.openLeads;
  return (
    <Dialog
      open
      onClose={onDone}
      title={`Deactivate ${row.name}?`}
      description="They will be signed out and will not be able to sign in. Their past sales and earnings stay in every report."
      className="sm:max-w-md"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>Cancel</Button>
          <Button type="submit" form="deactivate-form" variant="danger" loading={pending} disabled={n > 0 && !to}>
            Deactivate user
          </Button>
        </>
      }
    >
    <form
      id="deactivate-form"
      className="space-y-4"
      action={(fd) =>
        start(async () => {
          const res = await setActiveAction(row.id, false, n > 0 ? to : null, row.role === "ADMIN" ? reauthFrom(fd) : undefined);
          if (res.ok) { toast.success(res.message); onDone(); } else toast.error(res.error);
        })
      }
    >
      {n > 0 ? (
        <Field label={`Reassign ${n} open ${n === 1 ? "lead" : "leads"} to`} htmlFor="de-to" hint="Open leads must have an owner so that nobody is left without a call back.">
          <Select id="de-to" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">Choose…</option>
            {others.map((o) => <option key={o.id} value={o.id}>{o.name} ({ROLE_LABEL[o.role]})</option>)}
            <option value="POOL">Unassigned pool (assign later)</option>
          </Select>
        </Field>
      ) : (
        <p className="text-sm text-fg-muted">{row.name} has no open leads, so nothing needs to be reassigned.</p>
      )}
      {row.role === "ADMIN" && <ConfirmItsYou meTwoStep={meTwoStep} />}
    </form>
    </Dialog>
  );
}

/** Reactivating an admin gives admin rights back, so it asks "Confirm it's you" too. */
function ReactivateAdminDialog({ row, meTwoStep, onDone }: { row: TeamRow; meTwoStep: boolean; onDone: () => void }) {
  const [pending, start] = useTransition();
  return (
    <Dialog
      open
      onClose={onDone}
      className="sm:max-w-md"
      title={`Reactivate ${row.name}?`}
      description="They can sign in again as an admin. All admins are told."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>Cancel</Button>
          <Button type="submit" form="reactivate-form" loading={pending}>Reactivate user</Button>
        </>
      }
    >
      <form
        id="reactivate-form"
        action={(fd) =>
          start(async () => {
            const res = await setActiveAction(row.id, true, null, reauthFrom(fd));
            if (res.ok) { toast.success(res.message); onDone(); } else toast.error(res.error);
          })
        }
      >
        <ConfirmItsYou meTwoStep={meTwoStep} />
      </form>
    </Dialog>
  );
}

type ModalState =
  | { kind: "create" }
  | { kind: "edit" | "reset" | "target" | "deactivate" | "reactivate" | "twostep"; row: TeamRow }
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
              {row.id === meId ? (
                // Your own password needs your current one: no reset from here.
                <Link className={item} role="menuitem" href="/change-password"><KeyRound className="h-4 w-4" /> Change my password</Link>
              ) : (
                <button className={item} role="menuitem" onClick={() => { setOpen(false); onOpen({ kind: "reset", row }); }}><KeyRound className="h-4 w-4" /> Reset password</button>
              )}
              {row.twoStep && row.id !== meId && (
                <button className={item} role="menuitem" onClick={() => { setOpen(false); onOpen({ kind: "twostep", row }); }}><ShieldOff className="h-4 w-4" /> Turn off two-step sign-in</button>
              )}
              {row.id !== meId && (
                <button
                  className={`${item} ${row.active ? "text-danger" : "text-success"}`}
                  role="menuitem"
                  onClick={() => {
                    if (row.active) { setOpen(false); onOpen({ kind: "deactivate", row }); }
                    else if (row.role === "ADMIN") { setOpen(false); onOpen({ kind: "reactivate", row }); }
                    else act(() => setActiveAction(row.id, true));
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
  const meTwoStep = rows.some((r) => r.id === meId && r.twoStep);
  const close = () => setModal(null);
  const status = (r: TeamRow) =>
    !r.active ? <Badge tone="muted">Inactive</Badge> : (
      <span className="inline-flex flex-wrap gap-1.5">
        <Badge tone="success" dot>Active</Badge>
        {r.mustChangePassword && <Badge tone="warning">Temporary password</Badge>}
        {r.twoStep && <Badge tone="info">Two-step</Badge>}
      </span>
    );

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
              <th scope="col">Member</th>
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
                <td className="tnum"><span className="font-medium">{r.approvals}</span> {r.approvals === 1 ? "approval" : "approvals"}<p className="text-xs text-fg-subtle">{formatINR(r.earning)} · {r.payoutShare}% share</p></td>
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
                <div><p className="text-fg-subtle">This month</p><p className="tnum font-medium">{r.approvals} {r.approvals === 1 ? "approval" : "approvals"} · {formatINR(r.earning)}</p></div>
                <div><p className="text-fg-subtle">Target</p><TargetCell row={r} /></div>
                <div><p className="text-fg-subtle">Team leader</p><p>{r.leaderName ?? "—"}</p></div>
                <div><p className="text-fg-subtle">Last login</p><p>{r.lastLoginAt ? relativeTime(r.lastLoginAt) : "Never"}</p></div>
              </div>
            </Card>
          </li>
        ))}
      </ul>

      {modal?.kind === "create" && <UserForm leaders={leaders} meTwoStep={meTwoStep} onDone={close} />}
      {modal?.kind === "edit" && <UserForm key={modal.row.id} row={modal.row} leaders={leaders} meTwoStep={meTwoStep} onDone={close} />}
      {modal?.kind === "reset" && <ResetForm row={modal.row} meTwoStep={meTwoStep} onDone={close} />}
      {modal?.kind === "target" && <TargetForm row={modal.row} onDone={close} />}
      {modal?.kind === "deactivate" && <DeactivateDialog row={modal.row} rows={rows} meTwoStep={meTwoStep} onDone={close} />}
      {modal?.kind === "reactivate" && <ReactivateAdminDialog row={modal.row} meTwoStep={meTwoStep} onDone={close} />}
      {modal?.kind === "twostep" && <TwoStepOffDialog row={modal.row} meTwoStep={meTwoStep} onDone={close} />}
    </>
  );
}
