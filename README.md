# Krikbuzz Live

A real-time cricket match centre with AI. *Every ball moves the match.*

**Live: https://kriketbuzz.duckdns.org**

The demo match plays by itself, and every ball reaches phones and computers over WebSocket from two
server instances. Fans can call the runs in an over, climb the leaderboard, chat, and ask questions
about the match in English, Hindi or Hinglish. Accounts, roles and the admin `/simulate` endpoint work.

**Checked on the live site, 27 December 2026:** all 73 contract tests; 50 viewers received every ball
once and in order, at most 2.6 s apart; the site was back 24 s after a restart of the server.
Real models (Gemini, with Qwen on Groq as backup) moderate chat, write commentary and understand
questions. In a short test each kept back 30 of 30 disguised insults.

**Not done yet:** a trial on a real phone, a 24-hour run, and sign-off of the scoring rules by a person
who knows the Laws ([docs/SCORING_RULES.md](docs/SCORING_RULES.md), section 4). The engine has been
checked against 1,774 real matches. The order of work is in [docs/SPEC.md](docs/SPEC.md), section 14.

## Run it

Needs Node 20.12 or later (24 recommended) and Docker.

```sh
npm install
npm run setup     # creates .env with new random secrets
npm run db:up     # PostgreSQL on port 5433, Redis on 6380
npm run build     # the web app
npm run dev       # http://localhost:3000
```

The server applies database migrations when it starts. The admin email and password are in `.env`.

While changing the web app, run `npm run dev:web` as well and open <http://localhost:5173>: it reloads
by itself and uses the server on port 3000.

Watch the match without the app: `GET /api/matches/demo/balls?since=0`, or WebSocket
`ws://localhost:3000/ws?matchId=demo&since=0`. A new database waits 30 s before its first ball. To
run a second instance, start it with another `PORT` and the same database and Redis.

## AI providers

Optional. Any service with an OpenAI-compatible API works: fill in the `AI_PRIMARY_*` values in `.env`,
and `AI_BACKUP_*` for a second one, then run `npm run eval` (or `npm run eval -- backup`). It
sends about 300 requests and reports whether the model meets the targets in the specification. Chat messages are
sent to the provider to be judged, without the fan's name or email.

| | With a provider | Without |
|---|---|---|
| Commentary | Bank lines, freshened while fans watch | Bank lines, written by AI during development |
| Ask | Also understands unusual wording, Hindi and Hinglish | Usual English questions; others are refused |
| Chat | Everything the model finds safe | Only known harmless words; others get 503 |
| Innings summary | Worded by the model | Template |

In all cases our own code calculates every number.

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

`npm run build && npm run test:e2e` plays full journeys in a real browser, at phone and desktop size,
with accessibility checks and a server restart. It uses the installed Edge on Windows and Chrome
elsewhere; set `E2E_CHANNEL` to change that.

`npm run check:live -- <address> [seconds]` watches a running site as 50 viewers and checks that every ball
reaches everybody once and in order. It only reads.

`npm run load -- [seconds] [stored balls] [full replays]` starts two servers and 50 viewers
who also predict and chat (unless `FANS=0`), then kills a server, reconnects everybody and pauses Redis. It needs the Docker services.

`npm run measure` prints simulator statistics from 20,000 matches. `npm run replay -- <folder>`
replays real matches from [Cricsheet](https://cricsheet.org) JSON files, which are not included here.

## Layout

| Path | Contents |
|---|---|
| `apps/server` | API server, migrations, integration and contract tests |
| `apps/web` | React web app and its browser tests |
| `packages/contract` | Request and response schemas and player figures, shared by server, tests and web app |
| `packages/engine` | Scoring rules, scorecard and match simulator. Pure code: no database, network or clock |
| `docs/SPEC.md` | Specification: the single source of truth |
| `docs/API_CONTRACT.md` | Every endpoint and message |
| `docs/SCORING_RULES.md` | Cricket scoring rules and required tests |

## Live server

`deploy/` runs the whole app on one Ubuntu server with Docker Compose: Caddy (HTTPS with an
automatic certificate), two app instances, PostgreSQL and Redis. Only Caddy can be reached from
outside. Fill in `deploy/.env` from `deploy/env.example` plus the `AI_*` lines of `.env`, then:

- `deploy/server-init.sh` prepares a new server; give it as the server's start-up script.
- `bash deploy/push.sh <host> <key file>` sends the committed code and starts it, one instance at a time.

To try the same setup on your computer, use `SITE_ADDRESS=:80`, `HTTP_PORT=8088` and
`HTTPS_PORT=8448` in the settings file, then
`docker compose -f deploy/compose.yml --env-file <file> up -d --build`.
