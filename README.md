# Traview

A multi-tenant SaaS that runs a travel agency's customers, enquiries, quotations, flight/visa/tour bookings, finances and team in one system.

Small and mid-sized travel agencies usually run on WhatsApp threads, spreadsheets and the memory of whoever handled the booking. Money leaks out quietly: a customer pays but the ticket is never issued, a visa misses its appointment because a document was never collected, a tour is sold before the supplier cost is known. Traview is built for agency owners and their staff. It gives them one record per booking, separates every status dimension (stage, payment, supplier, documents), and runs a rules engine that tells them what needs attention, who owns it and how much money is at stake. It is built first for Nigerian agencies (NGN plus USD/GBP/EUR, bank transfer first) and designed so other markets can be added.

![Screenshot](docs/screenshot.png)

## Features

- **Control Centre**: a prioritised worklist of detected issues (for example "paid but flight unconfirmed", "travelling tomorrow without a ticket", "visa documents missing near the deadline"), each with severity, owner, due date, recommended action and money at risk.
- **CRM**: customers with duplicate detection and a 360-degree profile, an enquiry pipeline, and quotations that convert into bookings (one booking per service, grouped under a trip).
- **Unified booking engine** with service-specific desks: flights (segments, PNR, tickets), visas (application and document checklist) and tour packages (participants, capacity). Workflows are predefined and configurable, and stage changes are guarded.
- **Finance**: invoices, payments allocated across invoices and currencies, credit notes, refunds with approval, supplier bills and payments, expenses, per-booking profit, and an append-only double-entry journal.
- **Documents**: private storage with signed URLs, file-type validation, versioning, and branded PDFs (quotation, invoice, receipt, itinerary).
- **Communications**: event-triggered email and SMS through pluggable providers, with agency-editable templates and real delivery statuses.
- **Team and access**: roles with granular permissions, branches, invitations, tasks, in-app notifications and a full audit trail.
- **Reports**: operational, financial and team reports with CSV export.
- **SaaS billing**: trial, subscription, grace period and read-only states through Paystack, plus a platform-admin area for agencies, plans and usage that cannot see agency customer or financial data.

## Tech stack

| Area | Tools |
|---|---|
| Frontend | React 19, TypeScript, Vite 6, Tailwind CSS 4, React Router 7, TanStack Query 5, Zustand, React Hook Form + Zod, Recharts |
| Backend | NestJS 11, TypeScript, Zod (config and request validation), JWT access tokens + rotating refresh cookies, argon2, Swagger, Helmet, rate limiting |
| Data | PostgreSQL 17, Prisma 6, decimal.js for money, optional Redis + BullMQ, local disk or S3/R2 storage, PDFKit |
| Tooling | npm workspaces, embedded-postgres for a zero-install local database, Jest, GitHub Actions CI, Docker Compose (optional) |

## Architecture

```
traview/
├── apps/
│   ├── api/                       NestJS modular monolith, REST under /api
│   │   ├── prisma/                schema.prisma (52 models), migrations, seed.ts
│   │   └── src/
│   │       ├── common/            auth guard, tenant context, permissions, money, audit, crypto
│   │       ├── config.ts          Zod-validated environment
│   │       └── modules/
│   │           ├── auth/          registration -> tenant provisioning, login, refresh rotation, invites
│   │           ├── agency/        profile, settings, branches, roles, support-access grants
│   │           ├── crm/           customers, enquiries, quotations -> booking conversion
│   │           ├── bookings/      booking engine, workflows.ts (stages + guards), trips, packages
│   │           ├── intelligence/  rules.ts (pure, unit tested), engine, Control Centre
│   │           ├── finance/       receivables, payables, summary.ts, ledger.service.ts (journal)
│   │           ├── documents/     storage drivers, versioning, PDF generation
│   │           ├── communications/ providers (console/Resend/Termii), templates, notifier
│   │           ├── work/  reports/  billing/  platform/
│   │           └── jobs/          queue.service.ts (Postgres or BullMQ), scheduler
│   └── web/                       React SPA
│       └── src/
│           ├── lib/               api.ts (fetch + token refresh), auth.ts (Zustand), hooks.ts (useApi/useAction)
│           ├── components/        AppShell, UI kit, shared dialogs and pickers
│           └── pages/             one folder per area: control-centre, bookings, finance, ...
├── scripts/                       dev.mjs (one-command dev), dev-db.mjs (embedded Postgres)
├── docs/                          FRONTEND_GUIDE.md (UI conventions + endpoint map)
└── docker-compose.yml             optional Postgres + Redis
```

### Request flow

1. The SPA calls `/api/...` through a small `fetch` wrapper (`apps/web/src/lib/api.ts`). In development, Vite proxies `/api` to the NestJS server, so the browser only talks to one origin.
2. A global `AuthGuard` verifies the short-lived access token, then loads the user's **membership from the database** to build the tenant context (`agencyId`, role, permissions, branch, subscription state). Nothing tenant-related is taken from the request body or headers.
3. Controllers declare required permissions. Services receive the context and scope every Prisma query by `agencyId`. A record from another tenant is reported as 404, not 403, so ids cannot be probed.
4. Writes that touch money run in one Prisma transaction that also posts balanced journal lines and an audit entry.
5. After a booking changes, the intelligence engine re-evaluates it. Background sweeps re-check open bookings on a schedule.

### State management on the client

- **Server state** lives in TanStack Query. `useApi(path, query)` keys queries by path. `useAction` wraps mutations: it shows the server's error as a toast and invalidates by path prefix (for example `invalidate: ['/bookings']`). Components never cache API data by hand.
- **Session state** is a small Zustand store. The access token is held **in memory only**. The refresh token is an httpOnly cookie, and a single-flight `refreshSession()` restores the session on page load and after a 401.
- Every route is lazy-loaded, and permission checks (`useCan`) gate both navigation and pages.

### Key decisions and trade-offs

- **Modular monolith, not microservices.** One deployable with clear module boundaries keeps transactions simple: a payment, its allocations, its journal lines and its audit row commit together. The cost is that modules share one database, so the boundaries are kept by convention, not by the network.
- **Application-level tenant isolation.** Every agency-owned table has `agencyId`, and the guard derives the tenant from the database. This is simple and fast. The trade-off is that one missed `where` would leak data, which is why Postgres row-level security is on the roadmap as a second layer.
- **Separate status dimensions instead of one status.** Lifecycle, service stage, payment, supplier, documentation and communication are separate columns. Health (`HEALTHY / ATTENTION / AT_RISK / BLOCKED`) is *derived* from them by explicit rules in `intelligence/rules.ts`. The rules are pure functions over a booking snapshot, so they are unit tested without a database.
- **Money correctness over convenience.** `Decimal` columns with decimal.js arithmetic. Each transaction stores its original currency, amount and the exchange rate actually used, and historical rows are never re-converted. If no supplier cost is recorded, profit shows "not calculable" instead of an invented number.
- **Append-only finance.** Posted records are never edited. Corrections are reversals, credit notes or voids, and each needs a reason. Database triggers block `UPDATE` and `DELETE` on the journal and audit tables, so a bug cannot rewrite history.
- **Idempotency wherever money moves.** Payment submissions take idempotency keys, bank references get soft duplicate detection, provider references are unique, and webhooks are recorded in an idempotent ledger and verified server-side.
- **No Redis required.** The default job queue is Postgres (`SELECT ... FOR UPDATE SKIP LOCKED`), and crons take a Postgres advisory lock so only one instance runs them. Setting `REDIS_URL` with `QUEUE_DRIVER=bullmq` switches to BullMQ without code changes. Notifications are always queued, so a provider outage never blocks saving a booking.
- **Pluggable providers.** Storage (local/S3), email (console/Resend), SMS (console/Termii) and payments sit behind adapters, so the whole system runs locally with no third-party accounts.

## Getting started

### Prerequisites

- Node.js 20 or newer (CI uses 22).
- Docker and a local PostgreSQL are not needed. `npm run db:start` runs PostgreSQL 17 from the `embedded-postgres` package installed by `npm install`.

### Environment

The API reads `apps/api/.env`. Copy the example; the defaults work for local development:

```bash
cp apps/api/.env.example apps/api/.env
```

See [`apps/api/.env.example`](apps/api/.env.example) for every option: `DATABASE_URL`, the JWT and encryption secrets (production refuses to start with the `change-me` placeholders), `QUEUE_DRIVER`, `STORAGE_DRIVER`, `EMAIL_DRIVER`, `SMS_DRIVER` and `PAYSTACK_SECRET_KEY`. Without Paystack configured, development uses a simulated checkout.

### Run it

```bash
npm install

# terminal 1: embedded PostgreSQL 17 on :5433 (data in ./.pgdata)
npm run db:start

# terminal 2: migrate, seed the demo agency, start the API
npm run db:migrate
npm run db:seed
npm run dev:api        # http://localhost:4000/api  (Swagger: /api/docs)

# terminal 3
npm run dev:web        # http://localhost:5173
```

Or use one command: `npm run dev` starts the embedded database if nothing is listening on :5433, creates `apps/api/.env` from the example if it is missing, applies migrations, starts the API, and starts Vite once the API answers. Run `npm run db:seed` once on a fresh database.

With Docker instead of the embedded database: `docker compose up -d` (PostgreSQL on :5433 and Redis), then the same migrate, seed and run steps.

Different ports: `PG_PORT` and `PG_DATA_DIR` configure the embedded database, `PORT`, `APP_URL` and `DATABASE_URL` configure the API, and `API_PROXY_TARGET` points the Vite proxy at the API (for example `API_PROXY_TARGET=http://localhost:4100 npm run dev:web -- --port 5200`).

### Demo accounts

All demo users have the password `Demo@12345`.

| User | Role |
|---|---|
| demo@traview.app | Agency owner (Skyline Travels & Tours) |
| emeka@traview.app | Manager |
| tunde@traview.app | Operations (ticketing) |
| amaka@traview.app | Operations (visas, Abuja branch) |
| ngozi@traview.app | Finance |
| admin@traview.app / `Admin@12345` | Platform super administrator |

The seed goes through the real services, so the Control Centre opens with genuine detections: a customer who has paid while their London flight is still unconfirmed, a passenger travelling tomorrow without a ticket, a UK visa with missing documents close to its deadline, a Dubai family tour with no supplier cost, an overdue invoice, an accepted quotation that was never converted, and more. All people, agencies and contact details in the seed are fictional.

### Tests and checks

```bash
npm test             # rules engine + financial summary unit tests (Jest)
npm run typecheck    # api + web
npm run build        # nest build, then tsc + vite build
```

CI (`.github/workflows/ci.yml`) applies migrations against a real Postgres service, then runs typecheck, tests and build.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | One-command local stack: embedded DB, migrations, API (watch), web |
| `npm run db:start` | Embedded PostgreSQL 17 on :5433 |
| `npm run db:migrate` | `prisma migrate deploy` |
| `npm run db:seed` | Plans, platform admin and the demo agency |
| `npm run dev:api` / `npm run dev:web` | Run one app in watch mode |
| `npm run typecheck` | `tsc --noEmit` for both apps |
| `npm test` | API unit tests |
| `npm run build` | Production builds of both apps |

## Roadmap and known limitations

- No ESLint config or end-to-end tests yet. Unit tests cover the rules engine and financial summary; the money-moving services still need integration tests against Postgres.
- Tenant isolation is enforced in application code. Postgres row-level security should be added as defence in depth.
- Email, SMS and Paystack run in console or simulated mode locally. Production needs real provider keys, delivery-status webhooks, S3/R2 storage, backups and monitoring.
- Out of scope for the MVP by design: WhatsApp, an AI assistant, a drag-and-drop workflow builder, GDS/airline integrations, a customer portal and native apps.
- A legal and privacy review against the Nigeria Data Protection Act 2023 is required before storing real customer data.

## Author

Lois Okereke · [github.com/Lois39](https://github.com/Lois39) · [linkedin.com/in/loisokereke](https://linkedin.com/in/loisokereke)

## Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): web on Vercel, API + PostgreSQL on Render, documents on Cloudflare R2.
