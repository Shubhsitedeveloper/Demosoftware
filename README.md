# GroMo Sales CRM

Software for credit card selling agencies whose agents sell through **GroMo**. It handles everything around GroMo: leads, calling, sharing GroMo links on WhatsApp, tracking sales, team earnings and payouts. AI helps on every step.

## Features

| Area | What it does |
|---|---|
| **Leads** | Add or import CSV (auto column detection), duplicate-number check, round-robin auto-assign, statuses, filters, bulk assign |
| **Calling** | Power-dialer queue (follow-ups, then hot leads), one-tap call / WhatsApp, outcome + notes, follow-up reminders, "save & next" |
| **GroMo links** | Each agent saves their own GroMo link per card; send on WhatsApp with templates or an AI-written message; every send is recorded |
| **Sale tracking** | Link Sent → Applied → Approved / Rejected, updated by agent or in bulk from a GroMo report (CSV) |
| **Earnings** | GroMo payout per approval, agent share %, agency margin, monthly payout report, mark-paid, export |
| **Leaderboard & targets** | Monthly targets (calls/day, sales, earning), ranking, progress bars |
| **Dashboard** | Role-aware KPIs, 14-day trend, funnel, top cards, sources |
| **AI Assistant** | Best card suggestion, hot/warm/cold lead score, objection help & call script (English/Hinglish/Hindi), WhatsApp message writer, call-note cleanup, ask-your-data, agent coaching |
| **Roles & security** | Admin / Team Leader / Agent with row-level access, masked numbers, admin-only export, audit log |

## Security

- Customer phone numbers are encrypted at rest (AES-256-GCM); duplicates are detected with a keyed hash (HMAC-SHA256), so plain numbers are never stored.
- Agents and team leaders see masked numbers (`XXXXXX1234`); calling/WhatsApp goes through a server redirect that checks access and writes an audit entry.
- Passwords: bcrypt (cost 12), 10+ chars with letters and digits; account locks for 15 min after 5 wrong attempts; login rate-limited per IP.
- Sessions: random 256-bit tokens, stored hashed, httpOnly + SameSite cookie, 7-day expiry, revocable ("logout other devices").
- Strict security headers (CSP, HSTS, X-Frame-Options DENY, nosniff, Referrer-Policy).
- Every server action validates input (zod) and checks role + data scope on the server.
- AI never receives phone numbers, PAN, Aadhaar, emails or customer names; free text is scrubbed before sending. Note: on Google's free Gemini tier, prompts may be used to improve Google's products; use a paid (billing-enabled) key for production.
- DPDP Act: consent captured per lead, do-not-call flag, data-retention purge tool, full audit trail.

## Run locally

```bash
npm install
cp .env.example .env      # then fill ENCRYPTION_KEY and HASH_KEY (command is in the file)
npm run setup             # creates the database and loads demo data
npm run dev               # open http://localhost:3000
```

Demo logins (password `Demo@12345`): `admin@agency.in`, `tl@agency.in`, `agent@agency.in`.
**Change these before real use** (Team page → reset password, or remove the demo users).

To enable AI, create a Google Gemini API key at https://aistudio.google.com/apikey and put it in `GEMINI_API_KEY`. The default model is `gemini-3.5-flash-lite` (low cost); change it with `AI_MODEL`. Without a key, every AI feature falls back to built-in rules, so the app still works.

## Production

1. Use PostgreSQL: in `prisma/schema.prisma` set `provider = "postgresql"` and `DATABASE_URL` to your database (e.g. Neon, Supabase, RDS).
2. Set `COOKIE_SECURE="true"` and serve over HTTPS.
3. Keep `ENCRYPTION_KEY` and `HASH_KEY` safe and backed up. If they are lost, stored phone numbers cannot be read.
4. `npm run build && npm start` (or deploy to Vercel / any Node host). Run `npx prisma db push` once against the production database. Do **not** run the seed in production.

## GroMo integration note

GroMo has no public API that we could find, so approvals and payouts come into the CRM either from agents updating the status or from an admin uploading GroMo's report (Sales → Import GroMo report). If GroMo gives your agency API access later, the import logic in `src/app/(app)/sales/import` is the place to connect it.

## Tech

Next.js 16 (App Router, server actions) · TypeScript · Tailwind CSS v4 · Prisma · SQLite/PostgreSQL · Google Gemini API · Recharts · Vitest.
