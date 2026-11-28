# GroMo Sales CRM

Software for credit card selling agencies whose agents sell through **GroMo**. It handles everything around GroMo: leads, calling, sharing GroMo links on WhatsApp, tracking sales, team earnings and payouts. AI helps on every step.

## Screenshots

| Dashboard | Leads |
|---|---|
| ![Dashboard](docs/screens/dashboard.png) | ![Leads](docs/screens/leads.png) |

| Sales | Earnings |
|---|---|
| ![Sales](docs/screens/sales.png) | ![Earnings](docs/screens/earnings.png) |

| AI Assistant | Calling on a phone | Agent dashboard on a phone |
|---|---|---|
| ![AI Assistant](docs/screens/ai.png) | <img src="docs/screens/mobile-calling.png" width="240" alt="Calling on a phone"> | <img src="docs/screens/mobile-dashboard.png" width="240" alt="Agent dashboard on a phone"> |

## Features

| Area | What it does |
|---|---|
| **Leads** | Add or import CSV (auto column detection), duplicate-number check, Do-Not-Call list, balanced auto-assign, statuses, filters, bulk assign |
| **Calling** | Power-dialer queue (follow-ups, then hot leads), one-tap call / WhatsApp, outcome + notes, follow-up reminders, "save & next" |
| **GroMo links** | Each agent saves their own GroMo link per card; send on WhatsApp with templates or an AI-written message; every send is recorded |
| **Sale tracking** | Link Sent → Applied → Approved / Rejected, updated by agent or in bulk from a GroMo report (CSV) |
| **Earnings** | GroMo payout per approval, agent share %, agency margin, monthly payout report, mark-paid, export |
| **Leaderboard & targets** | Monthly targets (calls/day, sales, earning), ranking, progress bars |
| **Dashboard** | Role-aware KPIs, 14-day trend, funnel, top cards, sources |
| **AI Assistant** | Best card suggestion, hot/warm/cold lead score, objection help & call script (English/Hinglish/Hindi), WhatsApp message writer, call-note cleanup, ask-your-data, agent coaching |
| **Roles & security** | Admin / Team Leader / Agent with row-level access, masked numbers, admin-only export, consent checks, readable audit log |
| **Team** | Add users, payout share, targets that carry forward each month, deactivate with lead reassignment |

## Security

- **Phone numbers** are encrypted at rest (AES-256-GCM). Duplicates are found with a keyed hash (HMAC-SHA256), so plain numbers are never stored.
- **Masking**: agents and team leaders see `XXXXXX1234`. Calling and WhatsApp go through a server redirect that checks access and consent, and writes an audit entry. Only an admin sees full numbers and can export.
- **Sign-in**: bcrypt (cost 12), passwords of 10+ characters with letters and digits. Wrong passwords are blocked per account and device (5 tries in 15 minutes) and per device overall (40 in 15 minutes) when the real client IP is known (Vercel, or `TRUST_PROXY`). Repeated wrong passwords for one account from anywhere only slow every attempt down by 3 seconds; the right password always works, so nobody can lock a colleague out. Error messages do not reveal whether an email exists. Counters live in the database, so they work on serverless hosts.
- **Sessions**: random 256-bit tokens stored hashed, httpOnly + SameSite cookie (Secure in production), 7-day expiry, signed out after 72 hours without use, revocable ("sign out other devices"). Deactivating a user or changing their role or password signs them out everywhere.
- **Headers**: CSP, HSTS, X-Frame-Options DENY, nosniff, Referrer-Policy, COOP/CORP. Scripts run only with a per-request nonce (`CSP_STRICT="false"` turns this off).
- **Every server action** validates input (zod) and checks role and data scope on the server.
- **AI privacy**: the AI never receives phone numbers, PAN, Aadhaar or emails, and customer names are removed from typed text before it is sent. "Ask your data" sends totals only. Note: on Google's free Gemini tier, prompts may be used to improve Google's products, so use a paid (billing-enabled) key for production.
- **Consent and Do-Not-Call (DPDP Act)**: a lead can be called or messaged only when consent is on record. Do-Not-Call numbers go on a permanent, hash-only suppression list that survives deletion, so the number cannot be re-imported or called again.
- **Retention and erasure** (Settings → Admin): delete old Not Interested / Rejected leads after a review step, or erase one customer by phone number on request. Both are audited; an erasure entry holds no name or number.
- **Audit log**: sign-ins (and failures), sign-outs, password and role changes, payout share changes, number use, exports, imports, payouts, purges, in plain sentences.

## Run locally

You need Node 20+ and a PostgreSQL database (local Postgres, or a free Neon database).

```bash
npm install
cp .env.example .env      # set DATABASE_URL, DATABASE_URL_UNPOOLED, ENCRYPTION_KEY and HASH_KEY (commands are in the file)
npm run setup             # applies the migrations and loads demo data (wipes that database)
npm run dev               # open http://localhost:3000
```

Demo logins (password `Demo@12345`): `admin@agency.in`, `tl@agency.in`, `agent@agency.in`.
**Change these before real use** (Team page → reset password, or deactivate the demo users).

To enable AI, create a Google Gemini API key at https://aistudio.google.com/apikey and put it in `GEMINI_API_KEY`. The default model is `gemini-3.5-flash-lite` (low cost); change it with `AI_MODEL`. Without a key every AI feature falls back to built-in rules and is marked "Quick answer", so the app still works.

### Environment variables

| Variable | Needed | What it is |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `DATABASE_URL_UNPOOLED` | yes | Direct (non-pooled) connection used for schema changes. Neon sets it; elsewhere repeat `DATABASE_URL` |
| `LINK_HOSTS` | no | Comma-separated domains allowed for agents' application links (e.g. your GroMo link domain) |
| `ENCRYPTION_KEY` | yes | 32 random bytes, base64. Encrypts phone numbers. **Back it up**: without it stored numbers cannot be read |
| `HASH_KEY` | yes | 32 random bytes, base64. Used for duplicate checks and the Do-Not-Call list |
| `GEMINI_API_KEY` | no | Turns AI on |
| `AI_MODEL` | no | Gemini model name (default `gemini-3.5-flash-lite`) |
| `TRUST_PROXY` | no | Set `"true"` only behind your own reverse proxy that sets `X-Real-IP`. Vercel is detected automatically. Otherwise forwarded IP headers are ignored because clients can fake them |
| `COOKIE_SECURE` | no | Cookies are Secure in production by default. Set `"false"` only for plain-http testing |
| `CSP_STRICT` | no | `"false"` turns off the nonce-based script policy (on by default) |
| `DEMO_SEED` | no | `"1"`: a production build fills an **empty** database with demo data |
| `DB_BASELINE_PUSH` | no | `"1"` for one deploy only: lets a `db push` database pick up additive schema changes before it is moved to migrations (see below) |
| `AUDIT_RETENTION_MONTHS` | no | Months the audit log keeps ordinary entries (default `24`, at least `6`; `0` keeps everything). Sign-ins, account, role and settings changes, payments, exports, erasures, purges and security alerts are kept forever. Pruned at most once a day, on sign-in |
| `TEST_DATABASE_URL` | no | Database for `npm run test:db` (a throwaway schema inside it is used); defaults to `DATABASE_URL` |

## Deploy on Vercel with Neon

1. In Vercel, import this GitHub repository as a new project.
2. Storage → add a **Neon** Postgres database and connect it to the project (this sets `DATABASE_URL` and `DATABASE_URL_UNPOOLED`).
3. Project → Settings → Environment Variables: add `ENCRYPTION_KEY` and `HASH_KEY` (generate each with `openssl rand -base64 32`), and `GEMINI_API_KEY` if you want AI.
4. Deploy. The `vercel-build` script runs `prisma generate`, applies the committed migrations with `prisma migrate deploy` (production deployments only; previews never touch the schema), then builds. See "Database migrations" below.
5. Create your first admin against the production database (never the demo seed, which wipes all data and refuses to run on a database that already has users):
   `ADMIN_EMAIL=you@agency.in ADMIN_PASSWORD='a-long-password-1' ADMIN_NAME='Your Name' DATABASE_URL=... npm run create-admin`

Any Node host works the same way: set the variables, run `npm run db:deploy`, then `npm run build && npm start` behind HTTPS.

**Health check**: `GET /api/health` returns `200 {"ok":true}` when the app can reach the database (503 otherwise). It needs no sign-in and exposes no data, so point your uptime monitor at it.

## Database migrations

The schema lives in `prisma/schema.prisma` and every change to it ships as a reviewed SQL migration in `prisma/migrations` (`0_init` is the baseline). `scripts/db-sync.mjs` (`npm run db:deploy`, also run by `vercel-build` and `npm run setup`) applies them:

- **Empty database, or one already using migrations**: `prisma migrate deploy` applies whatever is new.
- **Database created earlier with `prisma db push`** (tables but no `_prisma_migrations` table, e.g. the first demo): db-sync finds the newest migration whose schema equals the live one (it replays the migrations into a scratch schema that it drops afterwards) and marks only those as applied. `migrate deploy` then runs every later migration, with its triggers and backfills, and marked migrations that start with `-- db-sync: rerun-on-baseline` are run again (db push never creates triggers). If no migration matches, the build **stops and changes nothing**, and prints the SQL difference. When that difference only adds things, redeploy once with `DB_BASELINE_PUSH=1`: it runs `prisma db push` first, which refuses anything that would lose data, then baselines. Remove the variable afterwards.
- **After every deploy** db-sync checks that the triggers the app relies on exist (`Sale_referenceKey` keeps the GroMo reference key; `migrate diff` cannot see triggers) and fails the build otherwise.
- **Preview deployments** never touch the database. `DEMO_SEED="1"` still fills only an empty database with sample data.

To change the schema: edit `prisma/schema.prisma`, run `npm run db:migrate -- --name what_changed` against your local database (this writes the new migration folder), and commit both. CI fails if the schema and the migrations disagree. Keep changes additive on a database with data: a new unique constraint must first be checked against existing rows. Do not use `prisma db push` on a database you keep: it skips the hand-written trigger and backfill SQL in the migrations.

## Tests

- `npm test`: unit tests for the pure logic (no database).
- `npm run test:db`: the real server functions against PostgreSQL: create sale from a report row (including parallel double submits), report import, payouts with carried balances, two-step codes under parallel requests, the forced password change, and lead access for agent, team leader and admin. It uses `TEST_DATABASE_URL` (else `DATABASE_URL`) but only inside a new schema `test_<random>`: the migrations are applied there and the schema is dropped at the end, so the rest of the database is never read or changed. Only `next/headers`, `next/cache` and `next/navigation` are replaced with a fake request.

CI (`.github/workflows/ci.yml`) runs the type check, unit tests and ESLint, and in a second job with a PostgreSQL service checks that migrations match the schema, runs the deploy script on a fresh database and runs `npm run test:db`.

## GroMo integration note

GroMo has no public API that we could find, so approvals and payouts come into the CRM either from agents updating the status or from an admin uploading GroMo's report (Sales → Import GroMo report). If GroMo gives your agency API access later, the import logic in `src/app/(app)/sales/import` is the place to connect it.

## Tech

Next.js 16 (App Router, server actions) · TypeScript · Tailwind CSS v4 · Prisma · PostgreSQL · Google Gemini API · Recharts · Vitest.

Checks: `npm run lint` (type check) and `npm test` (unit tests).
