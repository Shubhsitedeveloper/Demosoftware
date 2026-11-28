"use client";

import { useState, useTransition, type ReactNode } from "react";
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
  { id: "objection", label: "Objection help", icon: MessageCircleQuestion },
  { id: "script", label: "Call script", icon: ScrollText },
  { id: "data", label: "Data se poocho", icon: BarChart3 },
  { id: "coach", label: "Coaching", icon: GraduationCap },
] as const;
type TabId = (typeof TABS)[number]["id"];
const CHIPS = ["Annual fee zyada hai", "CIBIL kam hai", "Pehle se card hai", "Baad mein call karo", "Online fraud ka darr", "Documents nahi hain"];
const LANGS = ["Hinglish", "Hindi", "English"];

function copy(text: string) {
  navigator.clipboard.writeText(text).then(() => toast.success("Copy ho gaya"), () => toast.error("Copy nahi hua"));
}

function SourceTag({ ai }: { ai: boolean }) {
  return ai ? (
    <Badge tone="accent"><Sparkles className="h-3 w-3" aria-hidden /> AI</Badge>
  ) : (
    <Badge tone="neutral">Built-in suggestion</Badge>
  );
}

function Privacy() {
  return (
    <p className="mt-4 flex items-center gap-1.5 text-xs text-fg-subtle">
      <Lock className="h-3.5 w-3.5" aria-hidden /> AI ko customer ka phone number, PAN ya naam nahi bheja jaata.
    </p>
  );
}

function Loading() {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="AI soch raha hai">
      <div className="skeleton h-4 w-3/4" />
      <div className="skeleton h-4 w-full" />
      <div className="skeleton h-4 w-2/3" />
    </div>
  );
}

export function AiTabs({ initialTab, cards, agents, me }: { initialTab?: string; cards: Opt[]; agents: { id: string; name: string }[]; me: { id: string; name: string; role: string } }) {
  const [tab, setTab] = useState<TabId>(TABS.some((t) => t.id === initialTab) ? (initialTab as TabId) : "objection");
  return (
    <div>
      <div role="tablist" aria-label="AI tools" className="-mx-4 mb-5 flex gap-1 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-xl px-4 text-sm font-medium transition-colors",
              tab === t.id ? "bg-primary text-on-primary" : "bg-surface text-fg-muted ring-1 ring-border hover:text-fg",
            )}
          >
            <t.icon className="h-4 w-4" aria-hidden /> {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === "objection" && <ObjectionTab cards={cards} />}
        {tab === "script" && <ScriptTab cards={cards} />}
        {tab === "data" && <DataTab role={me.role} />}
        {tab === "coach" && <CoachTab agents={agents} me={me} />}
      </div>
    </div>
  );
}

function Panel({ form, result }: { form: ReactNode; result: ReactNode }) {
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <Card>
        <CardBody className="pt-5">{form}</CardBody>
      </Card>
      <Card className="min-h-48">
        <CardBody className="pt-5">{result}</CardBody>
      </Card>
    </div>
  );
}

function ObjectionTab({ cards }: { cards: Opt[] }) {
  const [text, setText] = useState("");
  const [productId, setProductId] = useState("");
  const [language, setLanguage] = useState("Hinglish");
  const [res, setRes] = useState<{ reply: string; tips: string[]; ai: boolean } | null>(null);
  const [pending, start] = useTransition();
  const ask = (objection = text) =>
    start(async () => {
      const r = await objectionAction({ objection, productId: productId || null, language });
      if (!r.ok) return void toast.error(r.error);
      setRes({ ...r.data.result, ai: r.data.ai });
    });
  return (
    <Panel
      form={
        <form onSubmit={(e) => { e.preventDefault(); ask(); }} className="space-y-4">
          <Field label="Customer ne kya bola?" htmlFor="obj">
            <Textarea id="obj" value={text} onChange={(e) => setText(e.target.value)} placeholder='Jaise "fee bahut zyada hai, free wala nahi hai kya?"' maxLength={500} />
          </Field>
          <div className="flex flex-wrap gap-2">
            {CHIPS.map((c) => (
              <button key={c} type="button" onClick={() => { setText(c); ask(c); }} className="cursor-pointer rounded-full bg-surface-2 px-3 py-1.5 text-xs font-medium text-fg-muted hover:bg-primary-soft hover:text-primary">
                {c}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Card (optional)" htmlFor="obj-card">
              <Select id="obj-card" value={productId} onChange={(e) => setProductId(e.target.value)}>
                <option value="">Koi bhi</option>
                {cards.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </Select>
            </Field>
            <Field label="Bhasha" htmlFor="obj-lang">
              <Select id="obj-lang" value={language} onChange={(e) => setLanguage(e.target.value)}>
                {LANGS.map((l) => <option key={l}>{l}</option>)}
              </Select>
            </Field>
          </div>
          <Button type="submit" className="w-full" loading={pending} disabled={text.trim().length < 2}>
            <Sparkles className="h-4 w-4" aria-hidden /> Jawab batao
          </Button>
          <Privacy />
        </form>
      }
      result={
        pending ? <Loading /> : res ? (
          <div className="animate-in space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Ye bolo</h3>
              <SourceTag ai={res.ai} />
            </div>
            <blockquote className="rounded-xl border-l-4 border-primary bg-primary-soft/60 px-4 py-3 text-[15px] leading-relaxed">{res.reply}</blockquote>
            <Button variant="outline" size="sm" onClick={() => copy(res.reply)}><Copy className="h-3.5 w-3.5" aria-hidden /> Copy</Button>
            {res.tips.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-medium tracking-wide text-fg-subtle uppercase">Tips</h4>
                <ul className="list-disc space-y-1 pl-5 text-sm text-fg-muted">{res.tips.map((t) => <li key={t}>{t}</li>)}</ul>
              </div>
            )}
          </div>
        ) : (
          <Empty text="Customer ki baat likho ya upar se koi chip chuno. Jawab yahan aayega, live call mein padhne layak." />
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

function ScriptTab({ cards }: { cards: Opt[] }) {
  const [res, setRes] = useState<(Script & { ai: boolean }) | null>(null);
  const [pending, start] = useTransition();
  const submit = (fd: FormData) =>
    start(async () => {
      const o = Object.fromEntries([...fd.entries()].filter(([, v]) => v !== ""));
      const r = await scriptAction(o);
      if (!r.ok) return void toast.error(r.error);
      setRes({ ...r.data.result, ai: r.data.ai });
    });
  const asText = (s: Script) =>
    [`OPENING: ${s.opening}`, `SAWAL:\n- ${s.discovery.join("\n- ")}`, `PITCH: ${s.pitch}`, `CLOSE: ${s.close}`, ...s.objections.map((o) => `"${o.objection}" → ${o.reply}`)].join("\n\n");
  return (
    <Panel
      form={
        <form action={submit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Monthly income (₹)" htmlFor="s-inc"><Input id="s-inc" name="monthlyIncome" type="number" inputMode="numeric" min={0} placeholder="40000" /></Field>
            <Field label="CIBIL" htmlFor="s-cibil"><Input id="s-cibil" name="cibil" type="number" inputMode="numeric" min={300} max={900} placeholder="740" /></Field>
            <Field label="City" htmlFor="s-city"><Input id="s-city" name="city" placeholder="Lucknow" maxLength={60} /></Field>
            <Field label="Age" htmlFor="s-age"><Input id="s-age" name="age" type="number" inputMode="numeric" min={18} max={80} placeholder="30" /></Field>
            <Field label="Employment" htmlFor="s-emp">
              <Select id="s-emp" name="employment" defaultValue="">
                <option value="">Pata nahi</option>
                {EMPLOYMENT.map((e) => <option key={e} value={e}>{EMPLOYMENT_LABEL[e]}</option>)}
              </Select>
            </Field>
            <Field label="Bhasha" htmlFor="s-lang">
              <Select id="s-lang" name="language" defaultValue="Hinglish">{LANGS.map((l) => <option key={l}>{l}</option>)}</Select>
            </Field>
          </div>
          <Field label="Card" htmlFor="s-card">
            <Select id="s-card" name="productId" defaultValue="">
              <option value="">Customer ko chunne mein madad karo</option>
              {cards.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </Select>
          </Field>
          <Button type="submit" className="w-full" loading={pending}><ScrollText className="h-4 w-4" aria-hidden /> Script banao</Button>
          <Privacy />
        </form>
      }
      result={
        pending ? <Loading /> : res ? (
          <div className="animate-in space-y-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold">Call script</h3>
              <div className="flex items-center gap-2">
                <SourceTag ai={res.ai} />
                <Button variant="outline" size="sm" onClick={() => copy(asText(res))}><Copy className="h-3.5 w-3.5" aria-hidden /> Copy</Button>
              </div>
            </div>
            <Step n={1} title="Shuruaat">{res.opening}</Step>
            <Step n={2} title="Sawal poochho">
              <ul className="list-disc space-y-1 pl-5">{res.discovery.map((q) => <li key={q}>{q}</li>)}</ul>
            </Step>
            <Step n={3} title="Pitch">{res.pitch}</Step>
            <Step n={4} title="Close">{res.close}</Step>
            {res.objections.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-medium tracking-wide text-fg-subtle uppercase">Agar customer bole…</h4>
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
          <Empty text="Customer ki jaankari bharo (jo pata ho). AI aapke liye poori call ki script banayega." />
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
      ? ["Mera approval rate kitna hai?", "Kaunse card mein meri sabse zyada kamaai hui?", "Mujhe kis cheez par focus karna chahiye?"]
      : ["Is mahine kis agent ne sabse zyada kamaya?", "Kaunsa card sabse zyada approve hua?", "Kis source ke leads sabse achhe hain?", "Kis agent ka conversion sabse kam hai?"];
  const ask = (question = q) =>
    start(async () => {
      const r = await askDataAction({ question });
      if (!r.ok) return void toast.error(r.error);
      setRes(r.data);
    });
  return (
    <Panel
      form={
        <form onSubmit={(e) => { e.preventDefault(); ask(); }} className="space-y-4">
          <Field label="Apne data se sawal poochho" htmlFor="dq" hint="Pichhle 30 din ka data, sirf jo aap dekh sakte ho">
            <Textarea id="dq" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Is hafte kis agent ne sabse zyada links bheje?" maxLength={400} />
          </Field>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <button key={s} type="button" onClick={() => { setQ(s); ask(s); }} className="cursor-pointer rounded-full bg-surface-2 px-3 py-1.5 text-left text-xs font-medium text-fg-muted hover:bg-primary-soft hover:text-primary">
                {s}
              </button>
            ))}
          </div>
          <Button type="submit" className="w-full" loading={pending} disabled={q.trim().length < 3}><BarChart3 className="h-4 w-4" aria-hidden /> Poochho</Button>
          <Privacy />
        </form>
      }
      result={
        pending ? <Loading /> : res ? (
          <div className="animate-in space-y-4">
            {res.answer ? (
              <>
                <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Jawab</h3><SourceTag ai /></div>
                <p className="text-[15px] leading-relaxed whitespace-pre-line">{res.answer}</p>
              </>
            ) : (
              <p className="rounded-xl bg-surface-2 px-3 py-2 text-sm text-fg-muted">AI abhi uplabdh nahi hai. Neeche pichhle 30 din ke main numbers hain.</p>
            )}
            <div className="-mx-5">
              <Table>
                <thead><tr><th>Agent</th><th className="text-right!">Calls</th><th className="text-right!">Links</th><th className="text-right!">Approved</th><th className="text-right!">Kamaai</th></tr></thead>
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
          <Empty text="Jaise: “Kaunsa card sabse zyada approve hua?” — AI aapke apne numbers se jawab dega." />
        )
      }
    />
  );
}

type CoachRes = { headline: string; strengths: string[]; improve: { issue: string; action: string }[]; ai: boolean; me: Record<string, number>; avg: Record<string, number> };

function CoachTab({ agents, me }: { agents: { id: string; name: string }[]; me: { id: string; name: string; role: string } }) {
  const [agentId, setAgentId] = useState(me.role === "ADMIN" ? (agents[0]?.id ?? me.id) : me.id);
  const [res, setRes] = useState<CoachRes | null>(null);
  const [pending, start] = useTransition();
  const go = () =>
    start(async () => {
      const r = await coachAction({ agentId });
      if (!r.ok) return void toast.error(r.error);
      setRes({ ...r.data.result, ai: r.data.ai, me: r.data.me, avg: r.data.avg });
    });
  const rows: [string, string][] = [["calls", "Calls"], ["connected", "Connected"], ["linksSent", "Links sent"], ["approved", "Approved"], ["earning", "Kamaai"]];
  return (
    <Panel
      form={
        <div className="space-y-4">
          {me.role !== "AGENT" ? (
            <Field label="Agent chuno" htmlFor="c-agent">
              <Select id="c-agent" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </Field>
          ) : (
            <p className="text-sm text-fg-muted">Pichhle 30 din ke aapke kaam ko team average se compare karke AI batayega kahan sudhaar ho sakta hai.</p>
          )}
          <Button className="w-full" onClick={go} loading={pending}><GraduationCap className="h-4 w-4" aria-hidden /> Coaching lo</Button>
          {res && (
            <div className="-mx-5">
              <Table>
                <thead><tr><th>Pichhle 30 din</th><th className="text-right!">{me.role === "AGENT" ? "Aap" : "Agent"}</th><th className="text-right!">Team avg</th></tr></thead>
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
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-semibold">{res.headline}</h3>
              <SourceTag ai={res.ai} />
            </div>
            {res.strengths.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-medium tracking-wide text-success uppercase">Achha chal raha hai</h4>
                <ul className="space-y-1.5">{res.strengths.map((s) => <li key={s} className="rounded-xl bg-success-soft px-3 py-2 text-fg">{s}</li>)}</ul>
              </div>
            )}
            {res.improve.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-medium tracking-wide text-warning uppercase">Yahan sudhaar karo</h4>
                <ul className="space-y-2">
                  {res.improve.map((i) => (
                    <li key={i.issue} className="rounded-xl border border-border px-3 py-2.5">
                      <p className="font-medium">{i.issue}</p>
                      <p className="mt-1 text-fg-muted">→ {i.action}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <Empty text="Coaching lo dabao — numbers ke hisaab se specific tips milenge." />
        )
      }
    />
  );
}
