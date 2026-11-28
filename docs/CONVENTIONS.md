# Conventions (for everyone building features)

- Next.js 16 App Router. `params`/`searchParams` are Promises: `const { id } = await params`.
- Pages live in `src/app/(app)/<route>/page.tsx` (server components). Shell/layout already done.
- Every page: `const user = await requireUser([...roles?])` from `@/lib/auth`.
- Every server action: file with `"use server"`, `const user = await actionUser([...roles?])`, validate with zod (v4), wrap body in `run()` from `@/lib/action` returning `ActionResult`. Call `revalidatePath()` after writes. Log important writes with `audit(user.id, "entity.verb", "entity", id, meta)`.
- Row-level security: ALWAYS filter by `leadScope(user)` / `saleScope(user)` / `visibleUserIds(user)` from `@/lib/access`. Never trust ids from the client without scoping. Use `canAccessLead`.
- Phone numbers: stored encrypted. Show with `displayPhone(user, lead)` (masked for non-admins). Never send phone/PAN/name to AI. Use `normalizePhone`, `phoneHash`, `createLead` from `@/lib/leads`.
- AI: functions in `@/lib/ai`. Check `aiEnabled()`; if false, return a sensible rule-based fallback (never error). Call `aiGuard(user)` before every AI call.
- UI kit: `@/components/ui/{button,card,badge,input,misc,cn}`. Tokens: bg, surface, surface-2, fg, fg-muted, fg-subtle, border, border-strong, primary(-soft/-hover), success, warning, danger, info, accent (+ -soft). Rounded-2xl cards, rounded-xl inputs. Use `tnum` class on numbers. Icons: lucide-react (named imports only). Toasts: `import { toast } from "sonner"`.
- Copy: English, short and clear (e.g. "Lead saved", "No leads found").
- Formatting: `@/lib/format` (formatINR, formatDate, relativeTime, istStartOfDay, monthKey...). Labels/tones: `@/lib/constants`.
- Mobile first: works at 375px. Tap targets ≥ 40px. Tables collapse to cards on mobile (`hidden md:block` table + `md:hidden` list).
- Don't edit files you don't own. Shared libs in src/lib are read-only for feature work; add new files if needed.

## Fix round additions
- Database is PostgreSQL. Text search uses `{ contains: q, mode: "insensitive" }`. Every paginated `orderBy` ends with `{ id: "asc" }`.
- Dialogs: `Dialog` and `ConfirmDialog` from `@/components/ui/dialog` (props: open, onClose, title, description, footer, className). No hand-rolled overlays, no `window.confirm`.
- Solid coloured fills: `bg-success-solid` / `bg-danger-solid` with `text-on-solid` (never `text-white` on success/danger).
- Lead status: users may set only `MANUAL_LEAD_STATUSES` (`isManualLeadStatus`). LINK_SENT/APPLIED/APPROVED/REJECTED come from sales via `syncLeadStatus(leadId, tx)` in `@/lib/sales`.
- Sale state changes go through `nextSaleState()` in `@/lib/sales-core`; payout maths through `computeAgentPayout()`.
- GroMo report parsing: `parseGromoStatus`, `parseAmount`, `isDowngrade` in `@/lib/gromo-report`.
- Contact rules: `contactBlock(lead)` from `@/lib/leads` must pass before dial / WhatsApp / send link. DNC numbers also go to `setSuppressed(hash, true)`.
- AI: free text goes through `redact(text, [lead.name])` from `@/lib/redact` (pass the customer's name so it is scrubbed).
- Plurals: `plural(n, "lead")` from `@/lib/format`.
