# Lottery management platform: Proof of Concept

POC of a lottery management web platform for a lottery operator in the Dominican Republic.
**Sample data only: no real money, no real customers.** If the client approves it, the POC
becomes the starting point for Phase 1 development.

- Business rules and invariants, with the tests that check each one: [docs/RULES.md](docs/RULES.md)
- Unconfirmed assumptions waiting for the client: [docs/OPEN_QUESTIONS.md](docs/OPEN_QUESTIONS.md)
- Technical decisions that deviate from or refine the brief: [docs/DECISIONS.md](docs/DECISIONS.md)

## Layout

```
packages/rules-core   Pure TypeScript business rules. Zero runtime deps, no I/O, no clock, no DB.
apps/api              Node.js + Fastify + PostgreSQL 16 (Kysely, plain SQL migrations).
apps/web              React + Vite + react-i18next (Spanish default, English).
apps/api/migrations   Plain SQL migrations (append-only, checksummed).
docker/               PostgreSQL init scripts for the root docker-compose.yml (local PostgreSQL in Docker).
deploy/               Demo server: compose.yml (PostgreSQL + API + Caddy/HTTPS), Caddyfile, demo.sh.
Dockerfile            Images for the demo server (API; Caddy with the built web app).
scripts/ci.mjs        The CI script (`pnpm verify`).
scripts/pg-local.ps1  Start/stop a native PostgreSQL on Windows (where Docker cannot run).
tools/                Repo tooling: the "money never passes through Number" lint rule and its test.
docs/                 Spec, open questions, decisions.
```

## Prerequisites

- Node.js ≥ 22.12 (developed on Node 26)
- pnpm 10 (`corepack enable` picks up the version pinned in `package.json`)
- PostgreSQL 16 on localhost:5433 with a `lottery` role (password `lottery`) owning two databases,
  `lottery` (dev) and `lottery_test` (tests). Either:
  - **Docker:** `pnpm db:docker:up` creates exactly this, or
  - **Native on Windows** (no Docker, no admin rights): see [Native PostgreSQL on Windows](#native-postgresql-on-windows).

## Getting started

```sh
pnpm install
pnpm db:local:start   # or: pnpm db:docker:up
pnpm db:reset         # dev database: drop, migrate, seed (draw for today, Santo Domingo time)
pnpm verify           # typecheck + lint + all tests (incl. database tests) + translation key check
pnpm dev:api          # API on http://127.0.0.1:3000  (GET /api/health)
pnpm dev:web          # Web on http://localhost:5173  (proxies /api to the API)
```

Seeded users (demo data only): `admin`, `vendedor.a`, `vendedor.b`. On a local database the
password is `demo1234` (override with `SEED_PASSWORD`, at least 8 characters). Seeding any other
host gives every account its own random password, printed once. `pnpm db:seed 2026-12-29` seeds a draw for a given local date.

Configuration is via environment variables; see [.env.example](.env.example) for the variables and
their defaults. The defaults match `docker-compose.yml`, so no `.env` file is needed locally.

## Commands

| Command | What it does |
|---|---|
| `pnpm verify` | The CI script: runs every step below, prints a PASS/FAIL summary, exits non-zero on any failure; a failing step's full output is saved to `.ci/last-<step>-failure.log` |
| `pnpm typecheck` | `tsc` over every package (strict mode) |
| `pnpm lint` | ESLint (type-aware), zero warnings allowed |
| `pnpm test` | All Vitest suites across the workspace |
| `pnpm test:watch` | Vitest in watch mode |
| `pnpm i18n:check` | Fails if `es.json` and `en.json` do not have exactly the same keys (invariant 8) |
| `pnpm db:local:start` / `stop` / `status` | Native PostgreSQL on Windows (see below) |
| `pnpm db:docker:up` / `down` / `wipe` | PostgreSQL in Docker Compose (`wipe` deletes the volume) |
| `pnpm db:migrate` | Apply pending migrations to the dev database (`DATABASE_URL`) |
| `pnpm db:seed [YYYY-MM-DD]` | Insert the demo data into an empty dev database |
| `pnpm db:reset [YYYY-MM-DD]` | Drop, migrate and seed the dev database (local hosts only) |
| `pnpm db:reset --open-now[=MINUTES]` | Same, with a demo draw on sale right now (cut-off in 240 minutes by default) |
| `pnpm db:check` | Re-read the database and verify invariants 1–7 (exit 1 on any violation) |
| `pnpm --filter @lottery/rules-core test` | Run one package's tests |
| `pnpm dev:api` / `pnpm dev:web` | API on http://127.0.0.1:3000 and the web app on http://localhost:5173 (proxies `/api`) |
| `pnpm print:samples` | Regenerate the 80 mm PDF samples in `docs/print-samples/` (es/en, original/copy) from Chrome |
| `pnpm screenshots [before\|after]` | Every screen as admin and seller, in Spanish, at 1366×768 and 768×1024, into `docs/screenshots/<set>/` (own servers and the `lottery_e2e` database; fails on horizontal scroll) |
| `pnpm demo:data` | Local development database only: adds a realistic day through the API (4 lotteries, 3 branches, 4 sellers, 5 draws, 26 tickets, results and payments) and checks every step (expected refusals, totals that must agree, hand-computed prizes); exits 1 on a failed check. Reuses existing lotteries, branches and sellers; each run adds a new set of draws for today |
| `pnpm walkthrough` | The manual-test business day (`docs/MANUAL_TEST.md`, part B) driven through the screens: one screenshot per step and `log.txt` (console errors, HTTP refusals, overflow) in `docs/walkthrough/` |
| `pnpm demo:reset [MINUTES]` | Reset the demo data: accounts (random passwords printed once on the demo server) and a draw on sale now (local or `DEMO_DATABASE=1` only) |
| `E2E_BASE_URL=https://… E2E_PASSWORDS=admin=…,vendedor.a=…,vendedor.b=… pnpm e2e` | The same journeys against a deployed server (smoke test; see docs/DEPLOY.md step 8) |
| `pnpm e2e` | Journeys J1–J7 in Chrome against a real API and PostgreSQL (database `lottery_e2e`, reset every run; ports 3100/5174); report in `.ci/e2e-report` |

## Demo server

One Linux server with Docker Compose: PostgreSQL (not reachable from outside), the API and Caddy
(the web app, `/api` proxy, automatic HTTPS). Step by step in [docs/DEPLOY.md](docs/DEPLOY.md); the
15-minute presenter script (Spanish, English below) in [docs/DEMO.md](docs/DEMO.md). On the server:
`deploy/demo.sh up | reset [MIN] | backup | restore FILE | check | status | logs`.

## Native PostgreSQL on Windows

Used on machines where Docker cannot run. No installer and no admin rights:

1. Download the PostgreSQL 16 "binaries" zip from EnterpriseDB and extract its `bin`, `lib` and
   `share` folders to `%USERPROFILE%\pgsql16`.
2. If `initdb --version` exits silently, the Visual C++ 2015–2022 runtime is missing: install it, or
   copy Microsoft-signed `vcruntime140.dll`, `vcruntime140_1.dll` and `msvcp140.dll` into `bin`.
3. `initdb -D %USERPROFILE%\pgdata16 -U postgres -W -E UTF8 --no-locale --auth-host=scram-sha-256`,
   then append `port = 5433`, `listen_addresses = 'localhost'` and `timezone = 'UTC'` to
   `postgresql.conf`.
4. `pnpm db:local:start`, then as `postgres`: `CREATE ROLE lottery LOGIN PASSWORD 'lottery';`
   `CREATE DATABASE lottery OWNER lottery;` `CREATE DATABASE lottery_test OWNER lottery;`
   `CREATE DATABASE lottery_e2e OWNER lottery;` (journeys, `pnpm e2e`)

`PG_BIN` and `PG_DATA` override the default folders.

## Database tests

`pnpm test` runs the API's database tests against `TEST_DATABASE_URL` (default
`postgres://lottery:lottery@localhost:5433/lottery_test`). The setup drops and re-migrates that
database at the start of every run, and refuses to touch a database whose name does not end in
`_test`. Each database test runs in a transaction that is rolled back; the HTTP tests
(`apps/api/test/api`) call the real Fastify app with `inject` and reset the data before each test.

## Web app

React + Vite + react-i18next, in `apps/web`. Run it with `pnpm db:reset --open-now`, `pnpm dev:api`
and `pnpm dev:web`, then open http://localhost:5173 (users `admin`, `vendedor.a`, `vendedor.b`,
password `demo1234` on a local database).

- Every text comes from `src/i18n/locales/es.json` / `en.json` (typed keys); the language is saved
  per user. API refusals are shown as sentences in the user's language (`src/lib/errors.ts`), never
  as codes; the limit refusal marks each failing line "Disponible: RD$2".
- Money arrives as centavo strings and is formatted with BigInt only (`src/lib/money.ts`).
- Times are shown and typed in Santo Domingo time (`src/lib/time.ts`); countdowns use the server's
  clock (from the HTTP `Date` header), but whether a sale is allowed is always decided by the API.
- The sale screen checks each line with the same rules-core functions the API uses, before sending.
- Tickets print from the browser on 80 mm paper: the dialog opens after each sale; reprints are
  marked COPIA / COPY and recorded; admins see every print on the ticket page. Samples:
  `docs/print-samples/`. The business name comes from `BUSINESS_NAME`.
- `pnpm e2e` needs Google Chrome installed (`E2E_BROWSER_CHANNEL=msedge` for Edge) and the
  `lottery_e2e` database; it never touches the dev or test databases.

## API

All endpoints are under `/api`, JSON in and out. Money is a **string of centavos** both ways
(`"500"` = RD$5); instants are ISO 8601 with an offset on input and UTC on output. Errors are
`{ "error": { "code": "LIMIT_EXCEEDED", ...details } }`; the web app translates the code.
Roles per route are in `apps/api/src/routes/index.ts` and tested in
`apps/api/test/api/permissions.test.ts`. Rate limits: 5 failed logins per minute per username + IP
(`AUTH_RATE_LIMITED`), 10 unknown ticket codes (lookup or pay) per minute per session
(`RATE_LIMITED`; codes that exist are not limited); both answer `retryAfterSeconds`. Behind a reverse proxy set `TRUST_PROXY=1`.

| Area | Endpoints | Who |
| --- | --- | --- |
| Session | `POST /auth/login`, `POST /auth/logout`, `GET /me`, `PUT /me/language` | anyone / signed in |
| Directory | `GET,POST /lotteries`, `GET,POST /branches`, `GET,POST /sellers`, `PATCH /sellers/:id` | admin |
| Draws | `GET,POST /draws`, `GET,PUT /draws/:id`, `PUT /draws/:id/schedule` (times only; an opened draw until its opening time, D-8), `POST /draws/:id/open`, `POST /draws/:id/close` | admin |
| Limits | `GET /draws/:id/limits`, `PUT /draws/:id/limits/keys`, `PUT /draws/:id/limits/defaults/:betType`, `PUT /draws/:id/limits/total` | admin |
| Results | `POST /draws/:id/results/preview`, `PUT /draws/:id/results`, `GET /draws/:id/winners`, `GET /draws/:id/report` | admin |
| Selling | `GET /sell/draws` (on sale now, plus `upcoming`: opened, not yet at their opening time), `POST /tickets`, `GET /my/draws`, `GET /my/tickets?drawId=` | seller |
| Tickets | `GET /tickets/:code`, `POST /tickets/:code/pay` | admin or seller |

## Guard rails built into the scaffold

- **rules-core purity** is enforced three ways: its tsconfig has no Node/DOM types (so `console`,
  `fetch`, `process` do not compile); ESLint forbids non-relative imports, `Date`, `Math.random`,
  `Intl`, timers, `parseFloat` and `toFixed` in its source; a test asserts it has zero runtime dependencies.
- **Translation keys are typed:** `t('missing.key')` is a compile error, and the i18n test plus
  `pnpm i18n:check` require identical keys in both languages.
- **Database clock:** PostgreSQL runs with `timezone=UTC`; the database clock is the only sale clock
  (`clock_timestamp()` read inside the sale transaction, see RULES C-1).
- **Money is bigint end to end:** int8 columns read back as `BigInt`; ESLint forbids `Number()`,
  `parseInt`, `parseFloat` and unary `+` on money-named values in the API and web code.
- **The database re-checks the rules:** named CHECK constraints and guard triggers (limits, sale
  window, payment, status order, payout lock, immutable tickets). See `apps/api/test/db/constraints.test.ts`.
