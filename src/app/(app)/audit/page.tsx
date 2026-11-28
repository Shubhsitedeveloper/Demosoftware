import Link from "next/link";
import { ChevronLeft, ChevronRight, ShieldCheck } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Field, Input, Select } from "@/components/ui/input";
import { buttonClass } from "@/components/ui/button";
import { EmptyState, PageHeader, Table } from "@/components/ui/misc";
import { TZ } from "@/lib/format";
import { ACTION_GROUPS, describeAudit } from "@/lib/audit-text";
import { plural } from "@/lib/format";

export const metadata = { title: "Audit log" };

const PAGE_SIZE = 50;

function fmt(d: Date) {
  return new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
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
  const action = sp.action && ACTION_GROUPS.some((g) => g.value === sp.action) ? sp.action : undefined;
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
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { user: { select: { name: true } } },
    }),
    db.user.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  // Look up the names behind the ids so each row reads as a sentence.
  const idsOf = (entity: string) => [...new Set(logs.filter((l) => l.entity === entity && l.entityId).map((l) => l.entityId!))];
  const saleIds = idsOf("sale");
  const [leadRows, saleRows, productRows] = await Promise.all([
    db.lead.findMany({ where: { id: { in: idsOf("lead") } }, select: { id: true, name: true } }),
    saleIds.length ? db.sale.findMany({ where: { id: { in: saleIds } }, select: { id: true, leadId: true, lead: { select: { name: true } } } }) : [],
    db.product.findMany({ where: { id: { in: idsOf("product") } }, select: { id: true, name: true, bank: true } }),
  ]);
  const leadName = new Map(leadRows.map((l) => [l.id, l.name]));
  const saleLead = new Map(saleRows.map((x) => [x.id, x]));
  const productName = new Map(productRows.map((p) => [p.id, `${p.bank} ${p.name}`]));
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const rows = logs.map((l) => {
    const sale = l.entity === "sale" && l.entityId ? saleLead.get(l.entityId) : undefined;
    const text = describeAudit(l, {
      actor: l.user?.name,
      lead: l.entity === "lead" && l.entityId ? leadName.get(l.entityId) : sale?.lead.name,
      user: l.entity === "user" && l.entityId ? userName.get(l.entityId) : undefined,
      product: l.entity === "product" && l.entityId ? productName.get(l.entityId) : undefined,
    });
    return { id: l.id, at: fmt(l.createdAt), ip: l.ip && l.ip !== "direct" && l.ip !== "system" ? l.ip : null, ...text, href: text.href ?? (sale ? `/leads/${sale.leadId}` : null) };
  });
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
        <form className="grid grid-cols-2 gap-3 lg:grid-cols-[1fr_1fr_auto_auto_auto] lg:items-end" method="get">
          <Field label="Who" htmlFor="au-user" className="col-span-2 lg:col-span-1">
            <Select id="au-user" name="user" defaultValue={userId ?? ""}>
              <option value="">Everyone</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
          <Field label="What" htmlFor="au-action" className="col-span-2 lg:col-span-1">
            <Select id="au-action" name="action" defaultValue={action ?? ""}>
              <option value="">Everything</option>
              {ACTION_GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
            </Select>
          </Field>
          <Field label="From" htmlFor="au-from"><Input id="au-from" type="date" name="from" defaultValue={sp.from ?? ""} /></Field>
          <Field label="To" htmlFor="au-to"><Input id="au-to" type="date" name="to" defaultValue={sp.to ?? ""} /></Field>
          <div className="col-span-2 flex gap-2 lg:col-span-1">
            <button className={buttonClass("primary", "md", "flex-1")} type="submit">Apply</button>
            <Link href="/audit" className={buttonClass("ghost", "md")}>Clear</Link>
          </div>
        </form>
      </Card>

      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No records found" description="Try changing the filters." />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr><th scope="col">When (IST)</th><th scope="col">Type</th><th scope="col">What happened</th><th scope="col">Device IP</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="tnum whitespace-nowrap text-fg-muted">{r.at}</td>
                      <td><Badge tone={r.tone}>{r.label}</Badge></td>
                      <td className="max-w-xl">
                        <p className="break-words">{r.sentence}{r.href && <> <Link href={r.href} prefetch={false} className="font-medium text-primary hover:underline">Open lead</Link></>}</p>
                        {r.details.length > 0 && <p className="mt-0.5 text-xs break-words text-fg-muted">{r.details.join(" · ")}</p>}
                      </td>
                      <td className="font-mono text-xs text-fg-muted">{r.ip ?? <span className="font-sans">Not recorded</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <ul className="divide-y divide-border md:hidden">
              {rows.map((r) => (
                <li key={r.id} className="space-y-1.5 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge tone={r.tone}>{r.label}</Badge>
                    <span className="tnum text-xs text-fg-muted">{r.at}</span>
                  </div>
                  <p className="text-sm break-words">{r.sentence}</p>
                  {r.details.length > 0 && <p className="text-xs break-words text-fg-muted">{r.details.join(" · ")}</p>}
                  {r.href && <Link href={r.href} prefetch={false} className="inline-flex min-h-11 items-center text-sm font-medium text-primary">Open lead</Link>}
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="flex items-center justify-between border-t border-border px-4 py-3 text-sm">
          <p className="tnum text-fg-muted">{plural(total, "record")} · Page {page} of {pages}</p>
          <div className="flex gap-2">
            {page > 1 ? <Link href={qs(page - 1)} className={buttonClass("outline", "icon")} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></Link> : null}
            {page < pages ? <Link href={qs(page + 1)} className={buttonClass("outline", "icon")} aria-label="Next page"><ChevronRight className="h-4 w-4" /></Link> : null}
          </div>
        </div>
      </Card>
    </>
  );
}
