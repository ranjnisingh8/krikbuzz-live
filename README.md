# Krikbuzz Live

A real-time cricket match centre with AI. *Every ball moves the match.*

**Status: build step 2 of 11.** Accounts, roles, the database schema, the scoring engine and the
match simulator exist. The engine has been checked against 1,774 real matches, and still needs
sign-off by a person who knows the Laws (see [docs/SCORING_RULES.md](docs/SCORING_RULES.md), section 4). There is no live match, web app or
deployment yet. The order of work is in
[docs/SPEC.md](docs/SPEC.md), section 14.

## Run it

Needs Node 20.12 or later (24 recommended) and Docker.

```sh
npm install
npm run setup     # creates .env with new random secrets
npm run db:up     # PostgreSQL on port 5433, Redis on 6380
npm run dev       # http://localhost:3000/api/health
```

The server applies database migrations when it starts. The admin email and password are in `.env`.

## Test it

```sh
npm run typecheck
npm test
```

Tests recreate their own databases, whose names start with `krikbuzz_test_`, and never touch the
development one. To run the contract tests against a deployed server:

```sh
CONTRACT_BASE_URL=https://example.com npm run test:contract
```

This creates a few test accounts there. Add `CONTRACT_ADMIN_EMAIL` and `CONTRACT_ADMIN_PASSWORD`
to include the admin check.

`npm run measure` prints simulator statistics from 20,000 matches. `npm run replay -- <folder>`
replays real matches from [Cricsheet](https://cricsheet.org) JSON files, which are not included here.

## Layout

| Path | Contents |
|---|---|
| `apps/server` | API server, migrations, integration and contract tests |
| `packages/contract` | Request and response schemas, shared by server, tests and later the web app |
| `packages/engine` | Scoring rules, scorecard and match simulator. Pure code: no database, network or clock |
| `docs/SPEC.md` | Specification: the single source of truth |
| `docs/API_CONTRACT.md` | Every endpoint and message |
| `docs/SCORING_RULES.md` | Cricket scoring rules and required tests |
