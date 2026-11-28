"use client";

import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { LifeBuoy, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { objectionAction } from "@/app/(app)/ai/actions";
import { Chip } from "./chips";

const COMMON = ["Annual fee is too high", "My CIBIL is low", "I already have a card", "Call me later", "Worried about online fraud", "I don't have documents"];

type Answer = { reply: string; tips: string[]; ai: boolean; objection: string };

/** One tap during a live call: what to say when the customer pushes back. */
export function ObjectionHelp({ productId, cardLabel, aiOn, className }: { productId?: string | null; cardLabel?: string | null; aiOn: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [lang, setLang] = useState("English");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const resultRef = useRef<HTMLDivElement>(null);

  function ask(objection: string) {
    const q = objection.trim();
    if (q.length < 2 || pending) return;
    setAsked(q);
    start(async () => {
      const r = await objectionAction({ objection: q, productId: productId ?? null, language: lang });
      if (!r.ok) { toast.error(r.error); return; }
      setAnswer({ reply: r.data.result.reply, tips: r.data.result.tips, ai: r.data.ai, objection: q });
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
    });
  }

  return (
    <>
      <Button type="button" variant="outline" className={className} onClick={() => setOpen(true)}>
        <LifeBuoy className="h-4 w-4 text-accent" aria-hidden /> Objection help
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Objection help"
        description={cardLabel ? `What to say when the customer hesitates about the ${cardLabel}.` : "What to say when the customer hesitates."}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {COMMON.map((o) => (
              <Chip key={o} active={asked === o} onClick={() => ask(o)}>{o}</Chip>
            ))}
          </div>
          <form
            className="grid grid-cols-[minmax(0,1fr)_auto] gap-2"
            onSubmit={(e) => { e.preventDefault(); ask(text); }}
          >
            <Input aria-label="What did the customer say?" placeholder="Or type what the customer said" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} />
            <Button type="submit" loading={pending} disabled={text.trim().length < 2}>Ask</Button>
          </form>
          {aiOn && (
            <div className="flex items-center gap-2 text-[13px] text-fg-muted">
              <label htmlFor="oh-lang">Reply language</label>
              <Select id="oh-lang" value={lang} onChange={(e) => setLang(e.target.value)} className="w-auto">
                <option>English</option><option>Hinglish</option><option>Hindi</option>
              </Select>
            </div>
          )}
          <div ref={resultRef} aria-live="polite">
            {pending && !answer && <div className="skeleton h-24 rounded-xl" />}
            {answer && (
              <div className={`animate-in rounded-xl border border-accent/30 bg-accent-soft p-3 text-[13px] ${pending ? "opacity-60" : ""}`}>
                <p className="flex items-center gap-1.5 font-medium text-accent"><Sparkles className="h-3.5 w-3.5" aria-hidden /> {answer.ai ? "AI reply" : "Suggested reply"} for &ldquo;{answer.objection}&rdquo;</p>
                <p className="mt-1.5 text-sm text-fg">{answer.reply}</p>
                {answer.tips.length > 0 && (
                  <ul className="mt-2.5 space-y-1 text-fg-muted">
                    {answer.tips.map((t) => <li key={t} className="flex gap-2"><span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-fg-subtle" />{t}</li>)}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      </Dialog>
    </>
  );
}
