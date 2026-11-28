"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { BarChart3, Copy, GraduationCap, Lock, MessageCircleQuestion, ScrollText, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table } from "@/components/ui/misc";
import { cn } from "@/components/ui/cn";
import { EMPLOYMENT, EMPLOYMENT_LABEL } from "@/lib/constants";
import { formatINR } from "@/lib/format";
import { askDataAction, coachAction, objectionAction, scriptAction } from "./actions";

type Opt = { id: string; label: string };
const TABS = [
  { id: "objection", label: "Objections", icon: MessageCircleQuestion },
  { id: "script", label: "Script", icon: ScrollText },
  { id: "data", label: "Ask data", icon: BarChart3 },
  { id: "coach", label: "Coaching", icon: GraduationCap },
] as const;
type TabId = (typeof TABS)[number]["id"];
const CHIPS = ["Annual fee is too high", "My CIBIL is low", "I already have a card", "Call me later", "Worried about online fraud", "I don't have documents"];
const LANGS = ["English", "Hinglish", "Hindi"];

function copy(text: string) {
  navigator.clipboard.writeText(text).then(() => toast.success("Copied"), () => toast.error("Could not copy"));
}

function SourceTag({ ai, reason }: { ai: boolean; reason?: "off" | "error" }) {
  return ai ? (
    <Badge tone="info"><Sparkles className="h-3 w-3" aria-hidden /> AI</Badge>
  ) : (
    <Badge tone="neutral">{reason === "error" ? "Quick answer (AI unavailable)" : "Quick answer (AI key not set)"}</Badge>
  );
}

function Privacy() {
  return (
    <p className="mt-4 flex items-start gap-1.5 text-xs text-fg-muted">
      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> Phone numbers, PAN, Aadhaar, emails and customer names are removed before anything is sent to the AI.
    </p>
  );
}

function Loading() {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="AI is thinking">
      <div className="skeleton h-4 w-3/4" />
      <div className="skeleton h-4 w-full" />
      <div className="skeleton h-4 w-2/3" />
    </div>
  );
}

export function AiTabs({ initialTab, defaultLanguage, cards, agents, me }: { initialTab?: string; defaultLanguage?: string; cards: Opt[]; agents: { id: string; name: string }[]; me: { id: string; name: string; role: string } }) {
  const lang = LANGS.includes(defaultLanguage ?? "") ? defaultLanguage! : "English";
  const [tab, setTab] = useState<TabId>(TABS.some((t) => t.id === initialTab) ? (initialTab as TabId) : "objection");
  return (
    <div>
      <div role="tablist" aria-label="AI tools" className="mb-5 grid grid-cols-2 gap-1.5 sm:flex">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            id={`ai-tab-${t.id}`}
            aria-controls="ai-panel"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "flex h-11 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-sm sm:px-4 font-medium transition-colors md:h-10",
              tab === t.id ? "bg-primary text-on-primary" : "bg-surface text-fg-muted ring-1 ring-border hover:text-fg",
            )}
          >
            <t.icon className="h-4 w-4" aria-hidden /> {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="ai-panel" aria-labelledby={`ai-tab-${tab}`}>
        {tab === "objection" && <ObjectionTab cards={cards} lang={lang} />}
        {tab === "script" && <ScriptTab cards={cards} lang={lang} />}
        {tab === "data" && <DataTab role={me.role} />}
        {tab === "coach" && <CoachTab agents={agents} me={me} />}
      </div>
    </div>
  );
}

/** `busy` flips to true when a request starts: on phones the answer card is below the form, so bring it into view. */
function Panel({ form, result, busy }: { form: ReactNode; result: ReactNode; busy: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!busy || !el) return;
    const r = el.getBoundingClientRect();
    if (r.top > window.innerHeight * 0.6 || r.top < 0) {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    }
  }, [busy]);
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <Card>
        <CardBody className="pt-5">{form}</CardBody>
      </Card>
      <div ref={ref} className="min-w-0 scroll-mt-20" aria-live="polite">
        <Card className="h-full min-h-48">
          <CardBody className="pt-5">{result}</CardBody>
        </Card>
      </div>
    </div>
  );
}

function ObjectionTab({ cards, lang }: { cards: Opt[]; lang: string }) {
  const [text, setText] = useState("");
  const [productId, setProductId] = useState("");
  const [language, setLanguage] = useState(lang);
  const [res, setRes] = useState<{ reply: string; tips: string[]; ai: boolean; reason?: "off" | "error" } | null>(null);
  const [pending, start] = useTransition();
  const ask = (objection = text) =>
    start(async () => {
      const r = await objectionAction({ objection, productId: productId || null, language });
      if (!r.ok) return void toast.error(r.error);
      setRes({ ...r.data.result, ai: r.data.ai, reason: r.data.reason });
    });
  return (
    <Panel
      busy={pending}
      form={
        <form onSubmit={(e) => { e.preventDefault(); ask(); }} className="space-y-4">
          <Field label="What did the customer say?" htmlFor="obj">
            <Textarea id="obj" value={text} onChange={(e) => setText(e.target.value)} placeholder='For example: "The fee is too high. Is there a free card?"' maxLength={500} />
          </Field>
          <div className="flex flex-wrap gap-2">
            {CHIPS.map((c) => (
              <button key={c} type="button" onClick={() => { setText(c); ask(c); }} className="min-h-11 cursor-pointer rounded-full bg-surface-2 px-4 py-2.5 text-[13px] font-medium text-fg-muted hover:bg-primary-soft hover:text-primary md:min-h-9">
                {c}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Card (optional)" htmlFor="obj-card">
              <Select id="obj-card" value={productId} onChange={(e) => setProductId(e.target.value)}>
                <option value="">Any card</option>
                {cards.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </Select>
            </Field>
            <Field label="Language" htmlFor="obj-lang">
              <Select id="obj-lang" value={language} onChange={(e) => setLanguage(e.target.value)}>
                {LANGS.map((l) => <option key={l}>{l}</option>)}
              </Select>
            </Field>
          </div>
          <Button type="submit" className="w-full" loading={pending} disabled={text.trim().length < 2}>
            <Sparkles className="h-4 w-4" aria-hidden /> Get reply
          </Button>
          <Privacy />
        </form>
      }
      result={
        pending ? <Loading /> : res ? (
          <div className="animate-in space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Say this</h3>
              <SourceTag ai={res.ai} reason={res.reason} />
            </div>
            <blockquote className="rounded-xl border-l-4 border-primary bg-primary-soft/60 px-4 py-3 text-[15px] leading-relaxed">{res.reply}</blockquote>
            <Button variant="outline" size="sm" onClick={() => copy(res.reply)}><Copy className="h-3.5 w-3.5" aria-hidden /> Copy reply</Button>
            {res.tips.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-medium tracking-wide text-fg-subtle uppercase">Tips</h4>
                <ul className="list-disc space-y-1 pl-5 text-sm text-fg-muted">{res.tips.map((t) => <li key={t}>{t}</li>)}</ul>
              </div>
            )}
          </div>
        ) : (
          <Empty text="Type what the customer said, or pick a common objection. The reply appears here, short enough to read during a live call." />
        )
      }
    />
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="flex h-full min-h-40 flex-col items-center justify-center text-center text-sm text-fg-muted">
      <Sparkles className="mb-2 h-6 w-6 text-fg-subtle" aria-hidden />
      {text}
    </div>
  );
}

type Script = { opening: string; discovery: string[]; pitch: string; close: string; objections: { objection: string; reply: string }[] };

function ScriptTab({ cards, lang }: { cards: Opt[]; lang: string }) {
  const [res, setRes] = useState<(Script & { ai: boolean; reason?: "off" | "error" }) | null>(null);
  const [pending, start] = useTransition();
  const submit = (fd: FormData) =>
    start(async () => {
      const o = Object.fromEntries([...fd.entries()].filter(([, v]) => v !== ""));
      const r = await scriptAction(o);
      if (!r.ok) return void toast.error(r.error);
      setRes({ ...r.data.result, ai: r.data.ai, reason: r.data.reason });
    });
  const asText = (s: Script) =>
    [`OPENING: ${s.opening}`, `QUESTIONS:\n- ${s.discovery.join("\n- ")}`, `PITCH: ${s.pitch}`, `CLOSE: ${s.close}`, ...s.objections.map((o) => `"${o.objection}" → ${o.reply}`)].join("\n\n");
  return (
    <Panel
      busy={pending}
      form={
        <form action={submit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Monthly income (₹)" htmlFor="s-inc"><Input id="s-inc" name="monthlyIncome" type="number" inputMode="numeric" min={0} placeholder="40000" /></Field>
            <Field label="CIBIL" htmlFor="s-cibil"><Input id="s-cibil" name="cibil" type="number" inputMode="numeric" min={300} max={900} placeholder="740" /></Field>
            <Field label="City" htmlFor="s-city"><Input id="s-city" name="city" placeholder="Lucknow" maxLength={60} autoComplete="off" /></Field>
            <Field label="Age" htmlFor="s-age"><Input id="s-age" name="age" type="number" inputMode="numeric" min={18} max={80} placeholder="30" /></Field>
            <Field label="Employment" htmlFor="s-emp">
              <Select id="s-emp" name="employment" defaultValue="">
                <option value="">Not known</option>
                {EMPLOYMENT.map((e) => <option key={e} value={e}>{EMPLOYMENT_LABEL[e]}</option>)}
              </Select>
            </Field>
            <Field label="Language" htmlFor="s-lang">
              <Select id="s-lang" name="language" defaultValue={lang}>{LANGS.map((l) => <option key={l}>{l}</option>)}</Select>
            </Field>
          </div>
          <Field label="Card" htmlFor="s-card">
            <Select id="s-card" name="productId" defaultValue="">
              <option value="">Help the customer choose</option>
              {cards.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </Select>
          </Field>
          <Button type="submit" className="w-full" loading={pending}><ScrollText className="h-4 w-4" aria-hidden /> Create script</Button>
          <Privacy />
        </form>
      }
      result={
        pending ? <Loading /> : res ? (
          <div className="animate-in space-y-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">Call script</h3>
              <div className="flex items-center gap-2">
                <SourceTag ai={res.ai} reason={res.reason} />
                <Button variant="outline" size="sm" onClick={() => copy(asText(res))}><Copy className="h-3.5 w-3.5" aria-hidden /> Copy script</Button>
              </div>
            </div>
            <Step n={1} title="Opening">{res.opening}</Step>
            <Step n={2} title="Questions to ask">
              <ul className="list-disc space-y-1 pl-5">{res.discovery.map((q) => <li key={q}>{q}</li>)}</ul>
            </Step>
            <Step n={3} title="Pitch">{res.pitch}</Step>
            <Step n={4} title="Close">{res.close}</Step>
            {res.objections.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-medium tracking-wide text-fg-subtle uppercase">If the customer says</h4>
                <ul className="space-y-2">
                  {res.objections.map((o) => (
                    <li key={o.objection} className="rounded-xl bg-surface-2 px-3 py-2.5">
                      <p className="font-medium">“{o.objection}”</p>
                      <p className="mt-1 text-fg-muted">{o.reply}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <Empty text="Fill in what you know about the customer. You get a full call script built for that profile." />
        )
      }
    />
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="tnum grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary">{n}</span>
      <div className="min-w-0 flex-1">
        <p className="mb-0.5 text-xs font-medium tracking-wide text-fg-subtle uppercase">{title}</p>
        <div className="leading-relaxed">{children}</div>
      </div>
    </div>
  );
}

type Stats = Awaited<ReturnType<typeof askDataAction>> extends infer R ? (R extends { ok: true; data: infer D } ? D : never) : never;

function DataTab({ role }: { role: string }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Stats | null>(null);
  const [pending, start] = useTransition();
  const suggestions =
    role === "AGENT"
      ? ["What is my approval rate?", "Which card earned me the most?", "What should I focus on?"]
      : ["Which agent earned the most this month?", "Which card got the most approvals?", "Which lead source performs best?", "Which agent has the lowest conversion?"];
  const ask = (question = q) =>
    start(async () => {
      const r = await askDataAction({ question });
      if (!r.ok) return void toast.error(r.error);
      setRes(r.data);
    });
  return (
    <Panel
      busy={pending}
      form={
        <form onSubmit={(e) => { e.preventDefault(); ask(); }} className="space-y-4">
          <Field label="Ask a question about your data" htmlFor="dq" hint="Covers the last 30 days, limited to data you are allowed to see">
            <Textarea id="dq" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Which agent sent the most links this week?" maxLength={400} />
          </Field>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <button key={s} type="button" onClick={() => { setQ(s); ask(s); }} className="min-h-11 cursor-pointer rounded-full bg-surface-2 px-4 py-2.5 text-left text-[13px] font-medium text-fg-muted hover:bg-primary-soft hover:text-primary md:min-h-9">
                {s}
              </button>
            ))}
          </div>
          <Button type="submit" className="w-full" loading={pending} disabled={q.trim().length < 3}><BarChart3 className="h-4 w-4" aria-hidden /> Ask question</Button>
          <Privacy />
        </form>
      }
      result={
        pending ? <Loading /> : res ? (
          <div className="animate-in space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">{res.ai ? "Answer" : "Key numbers"}</h3><SourceTag ai={res.ai} reason={res.reason} /></div>
            <p className="text-[15px] leading-relaxed whitespace-pre-line">{res.answer}</p>
            {!res.ai && <p className="text-[13px] text-fg-muted">This is a summary of the numbers, not an answer to your exact question. The full table is below.</p>}
            <div className="-mx-5">
              <Table>
                <thead><tr><th scope="col">Agent</th><th className="text-right!">Calls</th><th className="text-right!">Links</th><th className="text-right!">Approved</th><th className="text-right!">Earnings</th></tr></thead>
                <tbody>
                  {res.stats.agents.map((a) => (
                    <tr key={a.id}><td className="font-medium">{a.agent}</td><td className="tnum text-right">{a.calls}</td><td className="tnum text-right">{a.linksSent}</td><td className="tnum text-right">{a.approved}</td><td className="tnum text-right">{formatINR(a.earning)}</td></tr>
                  ))}
                  <tr className="font-semibold"><td>Total</td><td className="tnum text-right">{res.stats.total.calls}</td><td className="tnum text-right">{res.stats.total.linksSent}</td><td className="tnum text-right">{res.stats.total.approved}</td><td className="tnum text-right">{formatINR(res.stats.total.earning)}</td></tr>
                </tbody>
              </Table>
            </div>
          </div>
        ) : (
          <Empty text="Try “Which card got the most approvals?” The answer comes from your own numbers." />
        )
      }
    />
  );
}

type CoachRes = { headline: string; strengths: string[]; improve: { issue: string; action: string }[]; ai: boolean; reason?: "off" | "error"; me: Record<string, number>; avg: Record<string, number> };

function CoachTab({ agents, me }: { agents: { id: string; name: string }[]; me: { id: string; name: string; role: string } }) {
  const [agentId, setAgentId] = useState(me.role === "ADMIN" ? (agents[0]?.id ?? me.id) : me.id);
  const [res, setRes] = useState<CoachRes | null>(null);
  const [pending, start] = useTransition();
  const go = () =>
    start(async () => {
      const r = await coachAction({ agentId });
      if (!r.ok) return void toast.error(r.error);
      setRes({ ...r.data.result, ai: r.data.ai, reason: r.data.reason, me: r.data.me, avg: r.data.avg });
    });
  const rows: [string, string][] = [["calls", "Calls"], ["connected", "Connected"], ["linksSent", "Links sent"], ["approved", "Approved"], ["earning", "Earnings"]];
  return (
    <Panel
      busy={pending}
      form={
        <div className="space-y-4">
          {me.role !== "AGENT" ? (
            <Field label="Choose an agent" htmlFor="c-agent">
              <Select id="c-agent" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </Field>
          ) : (
            <p className="text-sm text-fg-muted">Compares your last 30 days with the team average and shows where you can improve.</p>
          )}
          <Button className="w-full" onClick={go} loading={pending}><GraduationCap className="h-4 w-4" aria-hidden /> Get coaching</Button>
          {res && (
            <div className="-mx-5">
              <Table>
                <thead><tr><th scope="col">Last 30 days</th><th className="text-right!">{me.role === "AGENT" ? "You" : "Agent"}</th><th className="text-right!">Team avg</th></tr></thead>
                <tbody>
                  {rows.map(([k, l]) => (
                    <tr key={k}><td>{l}</td><td className="tnum text-right font-medium">{k === "earning" ? formatINR(res.me[k]) : res.me[k]}</td><td className="tnum text-right text-fg-muted">{k === "earning" ? formatINR(res.avg[k]) : res.avg[k]}</td></tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
          <Privacy />
        </div>
      }
      result={
        pending ? <Loading /> : res ? (
          <div className="animate-in space-y-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="text-base font-semibold">{res.headline}</h3>
              <SourceTag ai={res.ai} reason={res.reason} />
            </div>
            {res.strengths.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-medium tracking-wide text-success uppercase">Going well</h4>
                <ul className="space-y-1.5">{res.strengths.map((s) => <li key={s} className="rounded-xl bg-success-soft px-3 py-2 text-fg">{s}</li>)}</ul>
              </div>
            )}
            {res.improve.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-medium tracking-wide text-warning uppercase">Improve here</h4>
                <ul className="space-y-2">
                  {res.improve.map((i) => (
                    <li key={i.issue} className="rounded-xl border border-border px-3 py-2.5">
                      <p className="font-medium">{i.issue}</p>
                      <p className="mt-1 text-fg-muted">{i.action}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <Empty text="Select “Get coaching” for specific tips based on the numbers." />
        )
      }
    />
  );
}
