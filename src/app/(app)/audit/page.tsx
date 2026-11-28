import Link from "next/link";
import { ChevronLeft, ChevronRight, ShieldCheck } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { buttonClass } from "@/components/ui/button";
import { EmptyState, PageHeader, Table } from "@/components/ui/misc";
import { TZ } from "@/lib/format";
import type { Tone } from "@/lib/constants";

export const metadata = { title: "Audit log" };

const PAGE_SIZE = 50;

const ACTION_GROUPS = ["login", "logout", "user", "lead", "sale", "target", "payout", "product", "template", "settings", "export", "phone"];

function fmt(d: Date) {
  return new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" }).format(d);
}

function tone(action: string): Tone {
  if (/failed|deactivate|delete|purge/.test(action)) return "danger";
  if (/export|reveal|password|unlock/.test(action)) return "warning";
  if (/create|success|approve/.test(action)) return "success";
  if (/update|assign/.test(action)) return "info";
  return "neutral";
}

function prettyMeta(meta: string | null): string | null {
  if (!meta) return null;
  try {
    const obj = JSON.parse(meta);
    const s = Object.entries(obj)
      .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
      .join(" · ");
    return s.length > 160 ? s.slice(0, 157) + "…" : s;
  } catch {
    return meta.slice(0, 160);
  }
}

/** Parse a YYYY-MM-DD date as an IST day range. */
function istDay(v: string | undefined, end = false): Date | undefined {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const [y, m, d] = v.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + (end ? 1 : 0)) - 330 * 60000);
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireUser(["ADMIN"]);
  const sp = await searchParams;
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const userId = sp.user || undefined;
  const action = sp.action && ACTION_GROUPS.includes(sp.action) ? sp.action : undefined;
  const from = istDay(sp.from);
  const to = istDay(sp.to, true);

  const where: Prisma.AuditLogWhereInput = {
    ...(userId ? { userId } : {}),
    ...(action ? { action: { startsWith: action } } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
  };

  const [total, logs, users] = await Promise.all([
    db.auditLog.count({ where }),
    db.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { user: { select: { name: true } } },
    }),
    db.user.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const qs = (p: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (v && k !== "page") q.set(k, v);
    q.set("page", String(p));
    return `/audit?${q.toString()}`;
  };

  return (
    <>
      <PageHeader title="Audit log" description="A record of every sign-in, change and export. Entries cannot be edited or deleted." />

      <Card className="mb-4 p-4">
        <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto_auto]" method="get">
          <Select name="user" defaultValue={userId ?? ""} aria-label="User">
            <option value="">All users</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
          <Select name="action" defaultValue={action ?? ""} aria-label="Action">
            <option value="">All actions</option>
            {ACTION_GROUPS.map((a) => <option key={a} value={a}>{a}.*</option>)}
          </Select>
          <Input type="date" name="from" defaultValue={sp.from ?? ""} aria-label="From date" />
          <Input type="date" name="to" defaultValue={sp.to ?? ""} aria-label="To date" />
          <div className="flex gap-2">
            <button className={buttonClass("primary", "md", "flex-1")} type="submit">Apply filters</button>
            <Link href="/audit" className={buttonClass("ghost", "md")}>Clear filters</Link>
          </div>
        </form>
      </Card>

      <Card>
        {logs.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No records found" description="Try changing the filters." />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr><th>Time (IST)</th><th>User</th><th>Action</th><th>Entity</th><th>Details</th><th>IP</th></tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td className="tnum whitespace-nowrap text-fg-muted">{fmt(l.createdAt)}</td>
                      <td className="whitespace-nowrap">{l.user?.name ?? <span className="text-fg-subtle">System / unknown</span>}</td>
                      <td><Badge tone={tone(l.action)}>{l.action}</Badge></td>
                      <td className="text-xs text-fg-muted">{l.entity ? <>{l.entity}{l.entityId && <span className="block font-mono text-fg-subtle">{l.entityId.slice(0, 12)}</span>}</> : "—"}</td>
                      <td className="max-w-md text-xs break-words text-fg-muted">{prettyMeta(l.meta) ?? "—"}</td>
                      <td className="font-mono text-xs text-fg-subtle">{l.ip ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <ul className="divide-y divide-border md:hidden">
              {logs.map((l) => (
                <li key={l.id} className="space-y-1.5 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={tone(l.action)}>{l.action}</Badge>
                    <span className="tnum text-xs text-fg-subtle">{fmt(l.createdAt)}</span>
                  </div>
                  <p className="text-sm">{l.user?.name ?? "System / unknown"} <span className="font-mono text-xs text-fg-subtle">· {l.ip ?? "—"}</span></p>
                  {prettyMeta(l.meta) && <p className="text-xs break-words text-fg-muted">{prettyMeta(l.meta)}</p>}
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="flex items-center justify-between border-t border-border px-4 py-3 text-sm">
          <p className="tnum text-fg-muted">{total.toLocaleString("en-IN")} records · Page {page}/{pages}</p>
          <div className="flex gap-2">
            {page > 1 ? <Link href={qs(page - 1)} className={buttonClass("outline", "icon")} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></Link> : null}
            {page < pages ? <Link href={qs(page + 1)} className={buttonClass("outline", "icon")} aria-label="Next page"><ChevronRight className="h-4 w-4" /></Link> : null}
          </div>
        </div>
      </Card>
    </>
  );
}
