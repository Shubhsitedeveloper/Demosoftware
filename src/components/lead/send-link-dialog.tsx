"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, MessageCircle, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Select, Textarea } from "@/components/ui/input";
import { Dialog } from "./dialog";
import { buildMessageAction, sendLinkAction } from "./actions";

export type SendLinkProps = {
  leadId: string;
  products: { id: string; label: string; hasLink: boolean }[];
  templates: { id: string; name: string }[];
  aiOn: boolean;
  dnc: boolean;
  open: boolean;
  onClose: () => void;
  defaultProductId?: string;
};

export function SendLinkDialog({ leadId, products, templates, aiOn, dnc, open, onClose, defaultProductId }: SendLinkProps) {
  const router = useRouter();
  const [productId, setProductId] = useState(defaultProductId ?? products[0]?.id ?? "");
  const [source, setSource] = useState<string>(templates[0]?.id ?? "AI");
  const [lang, setLang] = useState("English");
  const [message, setMessage] = useState("");
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [building, startBuild] = useTransition();
  const [sending, startSend] = useTransition();

  useEffect(() => {
    if (open) setProductId(defaultProductId ?? products[0]?.id ?? "");
  }, [open, defaultProductId, products]);

  function build(useAi = source === "AI") {
    if (!productId) return;
    setError(null);
    startBuild(async () => {
      const r = await buildMessageAction({ leadId, productId, templateId: useAi ? null : source, useAi, language: lang as "Hinglish" });
      if (!r.ok) { setError(r.error); setMessage(""); setLink(""); return; }
      setMessage(r.data.message);
      setLink(r.data.link);
    });
  }

  // Auto-build from template when product/template changes (AI only on click)
  useEffect(() => {
    if (open && productId && source !== "AI") build(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, productId, source]);

  function send(channel: "WHATSAPP" | "COPY") {
    // Open the window synchronously (popup blockers), then point it at the dial URL.
    const win = channel === "WHATSAPP" ? window.open("about:blank", "_blank") : null;
    startSend(async () => {
      const r = await sendLinkAction({ leadId, productId, message, channel });
      if (!r.ok) { win?.close(); toast.error(r.error); return; }
      if (channel === "WHATSAPP") {
        if (win) { win.opener = null; win.location.href = r.data.dialUrl; }
        else window.location.href = r.data.dialUrl;
      } else {
        try { await navigator.clipboard.writeText(message); toast.success("Message copied"); } catch { toast.error("Could not copy. Select the text and copy it manually."); }
      }
      toast.success("Link recorded. Lead moved to Link Sent.");
      onClose();
      router.refresh();
    });
  }

  const selected = products.find((p) => p.id === productId);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Send GroMo link"
      description="Send the application link to the customer on WhatsApp. Every link sent is recorded."
      footer={
        <>
          <Button variant="outline" onClick={() => send("COPY")} disabled={!message || sending || dnc}><Copy className="h-4 w-4" /> Copy message</Button>
          <Button variant="success" onClick={() => send("WHATSAPP")} loading={sending} disabled={!message || dnc}>
            {!sending && <MessageCircle className="h-4 w-4" />} Send on WhatsApp
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Card" htmlFor="sl-card" hint={selected && !selected.hasLink ? "You have no personal GroMo link saved, so the agency default link will be used" : undefined}>
          <Select id="sl-card" value={productId} onChange={(e) => setProductId(e.target.value)}>
            {products.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Field label="Message" htmlFor="sl-src">
            <Select id="sl-src" value={source} onChange={(e) => setSource(e.target.value)}>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              <option value="AI">Write with AI</option>
            </Select>
          </Field>
          {source === "AI" && (
            <Field label="Language" htmlFor="sl-lang">
              <Select id="sl-lang" value={lang} onChange={(e) => setLang(e.target.value)}>
                <option>English</option><option>Hinglish</option><option>Hindi</option>
              </Select>
            </Field>
          )}
        </div>
        {source === "AI" && (
          <Button variant="secondary" className="w-full" onClick={() => build(true)} loading={building}>
            {!building && <Sparkles className="h-4 w-4 text-accent" />} {aiOn ? (message ? "Rewrite message" : "Write message with AI") : "Create message (AI is off, a template will be used)"}
          </Button>
        )}
        {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{error}</p>}
        <Field label="Preview (you can edit this)" htmlFor="sl-msg">
          <Textarea id="sl-msg" value={message} onChange={(e) => setMessage(e.target.value)} rows={8} className="font-[inherit]" placeholder={building ? "Writing…" : ""} />
        </Field>
        {link && (
          <p className="flex items-center gap-2 truncate rounded-lg bg-surface-2 px-3 py-2 text-xs text-fg-muted">
            <Send className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{link}</span>
          </p>
        )}
      </div>
    </Dialog>
  );
}

export function SendLinkButton(props: Omit<SendLinkProps, "open" | "onClose">) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="lg" className="w-full" onClick={() => setOpen(true)} disabled={props.dnc || !props.products.length}>
        <Send className="h-4 w-4" /> Send GroMo link
      </Button>
      <SendLinkDialog {...props} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
