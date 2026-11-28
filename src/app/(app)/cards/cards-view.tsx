"use client";

import { useId, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Check, Copy, CreditCard, ExternalLink, Link2, Pencil, Plus, Search, ShieldCheck, Sparkles, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/misc";
import { cn } from "@/components/ui/cn";
import { Dialog } from "@/components/ui/dialog";
import { computeAgentPayout } from "@/lib/sales-core";
import { EMPLOYMENT, EMPLOYMENT_LABEL, type Employment } from "@/lib/constants";
import { formatINR } from "@/lib/format";
import { matchCards, type CardMatch } from "@/lib/eligibility";
import { saveMyLinkAction, toggleProductAction, upsertProductAction, type ProductInput } from "./actions";

export type CardItem = {
  id: string; name: string; bank: string; joiningFee: number; annualFee: number; minIncome: number; minCibil: number;
  minAge: number; maxAge: number; employment: string; cities: string; ltf: boolean; highlights: string; commission: number;
  defaultLink: string | null; active: boolean;
};

const fee = (n: number) => (n === 0 ? "Free" : formatINR(n));

/** Share % of the person looking at the page; null for the admin (who sees the full GroMo commission). */
type Share = number | null;
const earnText = (commission: number, share: Share) =>
  share === null ? `Commission ${formatINR(commission)}` : `You earn ${formatINR(computeAgentPayout(commission, share))}`;

export function CardsView({ cards, myLinks, isAdmin, share, needLinks = false }: { cards: CardItem[]; myLinks: Record<string, string>; isAdmin: boolean; share: Share; needLinks?: boolean }) {
  const [q, setQ] = useState("");
  const [bank, setBank] = useState("");
  const [ltfOnly, setLtfOnly] = useState(false);
  // Agents: "Without my link" narrows the catalog to the cards still to do (on from the dashboard's "Add my links").
  const [missingOnly, setMissingOnly] = useState(needLinks && !isAdmin);
  const [editing, setEditing] = useState<CardItem | "new" | null>(null);
  const banks = useMemo(() => [...new Set(cards.map((c) => c.bank))].sort(), [cards]);
  const list = cards.filter(
    (c) =>
      (!bank || c.bank === bank) &&
      (!ltfOnly || c.ltf) &&
      (!missingOnly || (c.active && !myLinks[c.id])) &&
      (!q || `${c.bank} ${c.name} ${c.highlights}`.toLowerCase().includes(q.toLowerCase())),
  );

  const missing = cards.filter((c) => c.active && !myLinks[c.id]);
  const noLinkAtAll = missing.filter((c) => !c.defaultLink).length;

  return (
    <div className="space-y-6">
      {!isAdmin && missing.length > 0 && (
        <div className="flex items-start gap-3 rounded-2xl border border-primary/30 bg-primary-soft/50 p-4 text-sm" role="status">
          <Link2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
          <p>
            <span className="font-medium">Save your own GroMo links.</span>{" "}
            {missing.length === 1 ? "1 card does" : `${missing.length} cards do`} not have your personal link yet
            {noLinkAtAll > 0 ? `, and ${noLinkAtAll} cannot be shared at all until you add one` : ""}. Copy each share link from the GroMo app and paste it under the card below, so every sale is credited to you.
            {!missingOnly && (
              <>
                {" "}
                <a
                  href="#catalog"
                  onClick={() => setMissingOnly(true)}
                  className="font-medium text-primary underline underline-offset-2"
                >
                  Show only these cards
                </a>
              </>
            )}
          </p>
        </div>
      )}
      <EligibilityChecker cards={cards.filter((c) => c.active)} share={share} />

      <section aria-labelledby="catalog">
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 id="catalog" className="text-[15px] font-semibold">Card catalog <span className="tnum font-normal text-fg-muted">({list.length})</span></h2>
          {isAdmin && <Button size="md" onClick={() => setEditing("new")}><Plus className="h-4 w-4" aria-hidden /> Add card</Button>}
        </div>
        <div className={cn("mb-4 grid grid-cols-1 gap-2", isAdmin ? "sm:grid-cols-[1fr_200px_auto]" : "sm:grid-cols-[1fr_200px_auto_auto]")}>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by card, bank or benefit" className="pl-9" aria-label="Search cards" />
          </div>
          <Select value={bank} onChange={(e) => setBank(e.target.value)} aria-label="Bank filter">
            <option value="">All banks</option>
            {banks.map((b) => <option key={b}>{b}</option>)}
          </Select>
          <label className="flex h-11 cursor-pointer items-center gap-2 md:h-10 rounded-xl border border-border-strong bg-surface px-3 text-sm">
            <input type="checkbox" checked={ltfOnly} onChange={(e) => setLtfOnly(e.target.checked)} className="h-4 w-4 accent-[var(--primary)]" />
            Lifetime free only
          </label>
          {!isAdmin && (
            <label className="flex h-11 cursor-pointer items-center gap-2 md:h-10 rounded-xl border border-border-strong bg-surface px-3 text-sm">
              <input type="checkbox" checked={missingOnly} onChange={(e) => setMissingOnly(e.target.checked)} className="h-4 w-4 accent-[var(--primary)]" />
              Without my link{missing.length > 0 && <span className="tnum text-fg-muted">({missing.length})</span>}
            </label>
          )}
        </div>
        {list.length === 0 ? (
          <Card>
            {missingOnly && missing.length === 0 ? (
              <EmptyState icon={Check} title="Every card has your link" description="Each sale you send is credited to you." />
            ) : (
              <EmptyState icon={CreditCard} title="No cards found" description="Try changing the filters." />
            )}
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {list.map((c) => (
              <ProductCard key={c.id} card={c} link={myLinks[c.id]} isAdmin={isAdmin} share={share} onEdit={() => setEditing(c)} />
            ))}
          </div>
        )}
      </section>

      {isAdmin && editing && <ProductDialog card={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function EligibilityChecker({ cards, share }: { cards: CardItem[]; share: Share }) {
  const [f, setF] = useState({ income: "", cibil: "", employment: "SALARIED", city: "", age: "" });
  const [results, setResults] = useState<CardMatch[] | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const check = () => {
    const n = (v: string) => (v.trim() === "" ? null : Number(v));
    setResults(matchCards({ monthlyIncome: n(f.income), cibil: n(f.cibil), employment: f.employment || null, city: f.city || null, age: n(f.age) }, cards));
  };
  const eligible = results?.filter((r) => r.eligible) ?? [];
  const blocked = results?.filter((r) => !r.eligible) ?? [];
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-primary" aria-hidden /> Eligibility checker</span>} description="Enter the customer's details to see which cards fit" />
      <CardBody>
        <form onSubmit={(e) => { e.preventDefault(); check(); }} className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <Field label="Income / month" htmlFor="e-inc"><Input id="e-inc" type="number" inputMode="numeric" min={0} value={f.income} onChange={set("income")} placeholder="35000" /></Field>
          <Field label="CIBIL" htmlFor="e-cibil"><Input id="e-cibil" type="number" inputMode="numeric" min={300} max={900} value={f.cibil} onChange={set("cibil")} placeholder="730" /></Field>
          <Field label="Employment" htmlFor="e-emp">
            <Select id="e-emp" value={f.employment} onChange={set("employment")}>
              {EMPLOYMENT.map((e) => <option key={e} value={e}>{EMPLOYMENT_LABEL[e]}</option>)}
            </Select>
          </Field>
          <Field label="City" htmlFor="e-city"><Input id="e-city" value={f.city} onChange={set("city")} placeholder="Jaipur" /></Field>
          <Field label="Age" htmlFor="e-age"><Input id="e-age" type="number" inputMode="numeric" min={18} max={80} value={f.age} onChange={set("age")} placeholder="28" /></Field>
          <div className="col-span-2 flex items-end md:col-span-1">
            <Button type="submit" className="w-full">Check eligibility</Button>
          </div>
        </form>
        {results && (
          <div className="animate-in mt-5 space-y-4">
            <p className="text-sm text-fg-muted">
              <span className="tnum font-semibold text-success">{eligible.length}</span> {eligible.length === 1 ? "card" : "cards"} eligible
              {blocked.length > 0 && <>, <span className="tnum">{blocked.length}</span> not eligible</>}
            </p>
            {eligible.length > 0 && (
              <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {eligible.slice(0, 6).map((r, i) => (
                  <li key={r.card.id} className={cn("rounded-xl border px-4 py-3", i === 0 ? "border-primary/40 bg-primary-soft/50" : "border-border")}>
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 text-sm font-medium break-words">
                        {i === 0 && <Sparkles className="mr-1 inline h-3.5 w-3.5 text-primary" aria-label="Best fit" />}
                        {r.card.bank} {r.card.name}
                      </p>
                      <span className="tnum shrink-0 text-sm font-semibold text-primary">{r.fit}% fit</span>
                    </div>
                    <p className="mt-1 text-xs text-fg-muted">{r.reasons.join(" · ") || "Criteria match"} · {earnText(r.card.commission, share)}</p>
                  </li>
                ))}
              </ul>
            )}
            {blocked.length > 0 && (
              <details className="rounded-xl border border-border px-4 py-2.5 text-sm">
                <summary className="-my-2.5 cursor-pointer py-3 text-fg-muted">Why these cards do not fit ({blocked.length})</summary>
                <ul className="mt-2 space-y-1.5">
                  {blocked.map((r) => (
                    <li key={r.card.id} className="flex items-start gap-2">
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" aria-hidden />
                      <span><span className="font-medium">{r.card.bank} {r.card.name}:</span> <span className="text-fg-muted">{r.blockers.join(", ")}</span></span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function ProductCard({ card: c, link, isAdmin, share, onEdit }: { card: CardItem; link?: string; isAdmin: boolean; share: Share; onEdit: () => void }) {
  const [editingLink, setEditingLink] = useState(false);
  const [url, setUrl] = useState(link ?? "");
  const [pending, start] = useTransition();
  const effective = link || c.defaultLink;
  // A new saved link from the server replaces the box's text (adjusted during render, not in an effect).
  const [seenLink, setSeenLink] = useState(link);
  if (link !== seenLink) { setSeenLink(link); setUrl(link ?? ""); }

  const save = () =>
    start(async () => {
      const r = await saveMyLinkAction({ productId: c.id, url: url.trim() });
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message);
      setEditingLink(false);
    });
  const toggle = () =>
    start(async () => {
      const r = await toggleProductAction({ id: c.id, active: !c.active });
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message);
    });
  const copy = () => effective && navigator.clipboard.writeText(effective).then(() => toast.success("Link copied"), () => toast.error("Could not copy the link"));

  return (
    <Card className={cn("flex flex-col", !c.active && "opacity-60")}>
      <div className="flex items-start justify-between gap-3 px-5 pt-5">
        <div className="min-w-0">
          <p className="text-xs font-medium text-fg-muted">{c.bank}</p>
          <h3 className="text-base font-semibold tracking-tight break-words">{c.name}</h3>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
          {c.ltf && <Badge tone="success">Lifetime free</Badge>}
          {!c.active && <Badge tone="muted">Inactive</Badge>}
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-px overflow-hidden border-y border-border bg-border text-center">
        <div className="bg-surface px-2 py-2.5"><dt className="text-[11px] text-fg-muted">Joining / Annual</dt><dd className="tnum mt-0.5 text-[13px] font-medium">{fee(c.joiningFee)} / {fee(c.annualFee)}</dd></div>
        <div className="bg-surface px-2 py-2.5"><dt className="text-[11px] text-fg-muted">Min income</dt><dd className="tnum mt-0.5 text-[13px] font-medium">{c.minIncome ? `${formatINR(c.minIncome)}/m` : "None"}</dd></div>
        <div className="bg-surface px-2 py-2.5"><dt className="text-[11px] text-fg-muted">Min CIBIL</dt><dd className="tnum mt-0.5 text-[13px] font-medium">{c.minCibil || "—"}</dd></div>
      </dl>
      <div className="flex-1 px-5 py-4">
        {c.highlights && (
          <ul className="space-y-1.5 text-[13px] text-fg-muted">
            {c.highlights.split("\n").filter(Boolean).slice(0, 4).map((h) => (
              <li key={h} className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden />{h}</li>
            ))}
          </ul>
        )}
        <p className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-success-soft px-3 py-2 text-[13px]">
          {share === null ? (
            <>
              <span className="text-success">GroMo commission per approval</span>
              <span className="tnum font-semibold text-success">{formatINR(c.commission)}</span>
            </>
          ) : (
            <>
              <span className="text-success">You earn per approval<span className="tnum block text-xs text-fg-muted">{share}% of GroMo&apos;s {formatINR(c.commission)}</span></span>
              <span className="tnum text-base font-semibold text-success">{formatINR(computeAgentPayout(c.commission, share))}</span>
            </>
          )}
        </p>
      </div>
      <div className="border-t border-border px-5 py-4">
        <p className="mb-2 text-xs font-medium text-fg-muted">My GroMo link {!link && c.defaultLink && <span className="font-normal text-fg-muted">(using the agency default)</span>}</p>
        {editingLink ? (
          <form onSubmit={(e) => { e.preventDefault(); save(); }} className="space-y-2">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" type="url" inputMode="url" aria-label={`GroMo link for ${c.name}`} autoFocus maxLength={500} />
            <p className="text-[11px] text-fg-muted">Paste your own share link for this card from the GroMo app. Leave it empty to use the default link.</p>
            <div className="flex gap-2">
              <Button size="md" type="submit" loading={pending}>Save link</Button>
              <Button size="md" variant="ghost" type="button" onClick={() => { setEditingLink(false); setUrl(link ?? ""); }}>Cancel</Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 basis-32 truncate rounded-lg bg-surface-2 px-2.5 py-1.5 font-mono text-xs text-fg-muted">{effective ?? "No link yet"}</p>
            {effective && (
              <>
                <Button size="icon" variant="ghost" onClick={copy} aria-label="Copy link"><Copy className="h-4 w-4" aria-hidden /></Button>
                <a href={effective} target="_blank" rel="noopener noreferrer" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg md:h-10 md:w-10" aria-label="Open link in a new tab"><ExternalLink className="h-4 w-4" aria-hidden /></a>
              </>
            )}
            <Button size="md" variant="outline" onClick={() => setEditingLink(true)}>{link ? "Change" : "Add link"}</Button>
          </div>
        )}
        {isAdmin && (
          <div className="mt-3 flex flex-wrap gap-2 border-t border-dashed border-border pt-3">
            <Button size="md" variant="secondary" onClick={onEdit}><Pencil className="h-3.5 w-3.5" aria-hidden /> Edit card</Button>
            <Button size="md" variant="ghost" onClick={toggle} loading={pending}>{c.active ? "Deactivate" : "Activate"}</Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function ProductDialog({ card, onClose }: { card: CardItem | null; onClose: () => void }) {
  const formId = useId();
  const [pending, start] = useTransition();
  const [emp, setEmp] = useState<Employment[]>(card ? (card.employment.split(",").filter(Boolean) as Employment[]) : ["SALARIED", "SELF_EMPLOYED", "BUSINESS"]);
  const submit = (fd: FormData) => {
    const g = (k: string) => String(fd.get(k) ?? "");
    const input: ProductInput = {
      id: card?.id,
      name: g("name"), bank: g("bank"),
      joiningFee: g("joiningFee") || 0, annualFee: g("annualFee") || 0,
      minIncome: g("minIncome") || 0, minCibil: g("minCibil") || 0,
      minAge: g("minAge") || 18, maxAge: g("maxAge") || 65,
      employment: emp, cities: g("cities"), ltf: fd.get("ltf") === "on",
      highlights: g("highlights"), commission: g("commission") || 0,
      defaultLink: g("defaultLink"), active: fd.get("active") === "on",
    };
    start(async () => {
      const r = await upsertProductAction(input);
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message);
      onClose();
    });
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={card ? "Edit card" : "Add card"}
      description="Eligibility rules decide which customers this card is suggested to."
      className="sm:max-w-2xl"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button type="submit" form={formId} loading={pending}>{card ? "Save card" : "Add card"}</Button>
        </>
      }
    >
      <form id={formId} action={submit}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Bank" htmlFor="p-bank"><Input id="p-bank" name="bank" defaultValue={card?.bank} required maxLength={80} /></Field>
          <Field label="Card name" htmlFor="p-name"><Input id="p-name" name="name" defaultValue={card?.name} required maxLength={80} /></Field>
          <Field label="Joining fee (₹)" htmlFor="p-jf"><Input id="p-jf" name="joiningFee" type="number" min={0} defaultValue={card?.joiningFee ?? 0} /></Field>
          <Field label="Annual fee (₹)" htmlFor="p-af"><Input id="p-af" name="annualFee" type="number" min={0} defaultValue={card?.annualFee ?? 0} /></Field>
          <Field label="Min income / month (₹)" htmlFor="p-mi"><Input id="p-mi" name="minIncome" type="number" min={0} defaultValue={card?.minIncome ?? 0} /></Field>
          <Field label="Min CIBIL" htmlFor="p-mc" hint="0 = no requirement"><Input id="p-mc" name="minCibil" type="number" min={0} max={900} defaultValue={card?.minCibil ?? 0} /></Field>
          <Field label="Min age" htmlFor="p-mina"><Input id="p-mina" name="minAge" type="number" min={18} max={100} defaultValue={card?.minAge ?? 18} /></Field>
          <Field label="Max age" htmlFor="p-maxa"><Input id="p-maxa" name="maxAge" type="number" min={18} max={100} defaultValue={card?.maxAge ?? 65} /></Field>
          <Field label="GroMo commission (₹ per approval)" htmlFor="p-com"><Input id="p-com" name="commission" type="number" min={0} defaultValue={card?.commission ?? 0} /></Field>
          <Field label="Default GroMo link" htmlFor="p-link"><Input id="p-link" name="defaultLink" type="url" placeholder="https://" defaultValue={card?.defaultLink ?? ""} maxLength={500} /></Field>
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-[13px] font-medium">Employment allowed</legend>
            <div className="flex flex-wrap gap-2">
              {EMPLOYMENT.map((e) => {
                const on = emp.includes(e);
                return (
                  <button key={e} type="button" aria-pressed={on} onClick={() => setEmp((s) => (on ? s.filter((x) => x !== e) : [...s, e]))}
                    className={cn("inline-flex min-h-11 cursor-pointer md:min-h-9 items-center rounded-full px-3 py-1.5 text-xs font-medium ring-1", on ? "bg-primary-soft text-primary ring-primary/30" : "bg-surface text-fg-muted ring-border")}>
                    {EMPLOYMENT_LABEL[e]}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <Field label="Cities" htmlFor="p-cities" hint='Comma separated, or "ALL"' className="sm:col-span-2"><Input id="p-cities" name="cities" defaultValue={card?.cities ?? "ALL"} maxLength={1000} /></Field>
          <Field label="Highlights (one benefit per line)" htmlFor="p-hl" className="sm:col-span-2"><Textarea id="p-hl" name="highlights" defaultValue={card?.highlights} maxLength={2000} /></Field>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" name="ltf" defaultChecked={card?.ltf} className="h-5 w-5 accent-[var(--primary)]" /> Lifetime free</label>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={card?.active ?? true} className="h-5 w-5 accent-[var(--primary)]" /> Active (agents can sell it)</label>
        </div>
      </form>
    </Dialog>
  );
}
