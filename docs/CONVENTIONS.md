# Conventions (for everyone building features)

- Next.js 16 App Router. `params`/`searchParams` are Promises: `const { id } = await params`.
- Pages live in `src/app/(app)/<route>/page.tsx` (server components). Shell/layout already done.
- Every page: `const user = await requireUser([...roles?])` from `@/lib/auth`.
- Every server action: file with `"use server"`, `const user = await actionUser([...roles?])`, validate with zod (v4), wrap body in `run()` from `@/lib/action` returning `ActionResult`. Call `revalidatePath()` after writes. Log important writes with `audit(user.id, "entity.verb", "entity", id, meta)`.
- Row-level security: ALWAYS filter by `leadScope(user)` / `saleScope(user)` / `visibleUserIds(user)` from `@/lib/access`. Never trust ids from the client without scoping. Use `canAccessLead`.
- Phone numbers: stored encrypted. Show with `displayPhone(user, lead)` (masked for non-admins). Never send phone/PAN/name to AI. Use `normalizePhone`, `phoneHash`, `createLead` from `@/lib/leads`.
- AI: functions in `@/lib/ai`. Check `aiEnabled()`; if false, return a sensible rule-based fallback (never error). Call `aiGuard(user)` before every AI call.
- UI kit: `@/components/ui/{button,card,badge,input,misc,cn}`. Tokens: bg, surface, surface-2, fg, fg-muted, fg-subtle, border, border-strong, primary(-soft/-hover), success, warning, danger, info, accent (+ -soft). Rounded-2xl cards, rounded-xl inputs. Use `tnum` class on numbers. Icons: lucide-react (named imports only). Toasts: `import { toast } from "sonner"`.
- Copy: Hinglish, short and friendly (e.g. "Lead save ho gaya", "Koi lead nahi mili").
- Formatting: `@/lib/format` (formatINR, formatDate, relativeTime, istStartOfDay, monthKey...). Labels/tones: `@/lib/constants`.
- Mobile first: works at 375px. Tap targets ≥ 40px. Tables collapse to cards on mobile (`hidden md:block` table + `md:hidden` list).
- Don't edit files you don't own. Shared libs in src/lib are read-only for feature work; add new files if needed.
