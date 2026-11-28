"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, MessageCircle, Send, ShieldAlert, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Select, Textarea } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { buildMessageAction, linkOptionsAction, sendLinkAction } from "./actions";

export type SendLinkProps = {
  leadId: string;
  products: { id: string; label: string; hasLink: boolean }[];
  templates: { id: string; name: string }[];
  aiOn: boolean;
  dnc: boolean;
  open: boolean;
  onClose: () => void;
  defaultProductId?: string;
  /** Called after a link was recorded (calling mode uses it to keep the queue card fresh). */
  onSent?: (productId: string) => void;
  /** Label of the trigger button (SendLinkButton only). */
  label?: string;
  size?: "md" | "lg";
  variant?: "primary" | "outline" | "secondary";
};

// Templates that confirm a result ("Application received", "Card approved") are not link messages.
const NOT_A_LINK = /approved|received|congrat|thank you for applying/i;

export function SendLinkDialog({ leadId, products, templates: allTemplates, aiOn, dnc, open, onClose, defaultProductId, onSent }: SendLinkProps) {
  const router = useRouter();
  const [productId, setProductId] = useState(defaultProductId ?? products[0]?.id ?? "");
  // Until the server confirms which templates carry the link, hide the obvious non-link ones by name.
  const [options, setOptions] = useState<{ templates: { id: string; name: string; followUp: boolean }[]; sentProductIds: string[]; block: string | null } | null>(null);
  const templates = options?.templates ?? allTemplates.filter((t) => !NOT_A_LINK.test(t.name)).map((t) => ({ ...t, followUp: /follow|remind/i.test(t.name) }));
  const alreadySent = !!options?.sentProductIds.includes(productId);
  const [source, setSource] = useState<string>(templates[0]?.id ?? "AI");
  const [touched, setTouched] = useState(false);
  const [lang, setLang] = useState("English");
  const [message, setMessage] = useState("");
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [building, startBuild] = useTransition();
  const [sending, startSend] = useTransition();

  // Each opening (or a new lead) starts from a clean form. Adjusted during render, so the last lead's message
  // never paints; the effect below only loads the options.
  const openKey = open ? leadId : null;
  const [seenOpenKey, setSeenOpenKey] = useState<string | null>(null);
  if (openKey !== seenOpenKey) {
    setSeenOpenKey(openKey);
    if (openKey) {
      setProductId(defaultProductId ?? products[0]?.id ?? "");
      setTouched(false);
      setOptions(null);
      setMessage("");
      setLink("");
      setError(null);
    }
  }
  useEffect(() => {
    if (!open) return;
    let live = true;
    void linkOptionsAction(leadId).then((r) => { if (live && r.ok) setOptions(r.data); });
    return () => { live = false; };
  }, [open, leadId]);

  // Default message: a reminder when this card's link was already sent, otherwise the first link template.
  // Chosen during render whenever the options or the card change, until the person picks one themselves.
  const [defaultedFor, setDefaultedFor] = useState<{ options: typeof options; alreadySent: boolean } | null>(null);
  if (open && options && !touched && (defaultedFor?.options !== options || defaultedFor.alreadySent !== alreadySent)) {
    setDefaultedFor({ options, alreadySent });
    const pick = (alreadySent ? options.templates.find((t) => t.followUp) : options.templates.find((t) => !t.followUp)) ?? options.templates[0];
    setSource(pick?.id ?? "AI");
  }

  function build(useAi = source === "AI") {
    if (!productId) return;
    startBuild(async () => {
      setError(null);
      const r = await buildMessageAction({ leadId, productId, templateId: useAi ? null : source, useAi, language: lang as "Hinglish" });
      if (!r.ok) { setError(r.error); setMessage(""); setLink(""); return; }
      setMessage(r.data.message);
      setLink(r.data.link);
    });
  }

  // Auto-build from template when product/template changes (AI only on click)
  useEffect(() => {
    if (open && options && !options.block && productId && source !== "AI") build(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options, productId, source]);

  function send(channel: "WHATSAPP" | "COPY") {
    if (sending) return;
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
      toast.success(r.data.resent ? "Reminder recorded on the lead." : "Link recorded. Mark it as applied once the customer finishes the form.");
      onSent?.(productId);
      onClose();
      router.refresh();
    });
  }

  const selected = products.find((p) => p.id === productId);
  const block = dnc ? "This customer asked not to be contacted (Do not call list), so no link can be sent." : options?.block ?? null;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Send GroMo link"
      description="Send the application link to the customer on WhatsApp. Every link sent is recorded."
      footer={
        <>
          <Button variant="outline" onClick={() => send("COPY")} disabled={!message || sending || !!block}><Copy className="h-4 w-4" /> Copy message</Button>
          <Button variant="success" onClick={() => send("WHATSAPP")} loading={sending} disabled={!message || !!block}>
            {!sending && <MessageCircle className="h-4 w-4" />} Send on WhatsApp
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {block && (
          <p className="flex items-start gap-2 rounded-xl bg-warning-soft px-3 py-2.5 text-[13px] text-warning" role="alert">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {block}
          </p>
        )}
        <Field
          label="Card"
          htmlFor="sl-card"
          hint={[
            alreadySent ? "You already sent this card's link to this customer. This will be recorded as a reminder." : null,
            selected && !selected.hasLink ? "You have no personal GroMo link saved, so the agency default link will be used." : null,
          ].filter(Boolean).join(" ") || undefined}
        >
          <Select id="sl-card" value={productId} onChange={(e) => setProductId(e.target.value)}>
            {products.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
          <Field label="Message" htmlFor="sl-src">
            <Select id="sl-src" value={source} onChange={(e) => { setTouched(true); setSource(e.target.value); }}>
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
      <Button size={props.size ?? "lg"} variant={props.variant ?? "primary"} className="w-full" onClick={() => setOpen(true)} disabled={props.dnc || !props.products.length}>
        <Send className="h-4 w-4" aria-hidden /> {props.label ?? "Send GroMo link"}
      </Button>
      {!props.dnc && !props.products.length && (
        <p className="mt-1.5 text-xs text-fg-muted">No GroMo link is saved yet. Add your links under Cards &amp; Links.</p>
      )}
      <SendLinkDialog {...props} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
