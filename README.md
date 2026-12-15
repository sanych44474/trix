# trix — AI personal trainer in a Telegram Mini App and an Android app

[![CI](https://github.com/sanych44474/trix/actions/workflows/ci.yml/badge.svg)](https://github.com/sanych44474/trix/actions/workflows/ci.yml)
[![CodeQL](https://github.com/sanych44474/trix/actions/workflows/codeql.yml/badge.svg)](https://github.com/sanych44474/trix/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

An AI strength & nutrition coach that lives in a Telegram Mini App and a native Android app. It
interviews a new user the way a real trainer would, generates a tailored training + nutrition
plan, reminds you on training days, tracks what was actually done, follows strength progress,
logs macros from text or a meal photo, and answers coaching questions.

Beyond the solo AI path it also supports **real human trainers and their clients**, and an
opt-in **global leaderboard**. Three clients share one backend: the **Telegram Mini App**, the
**Android app**, and a Telegram bot that keeps only sign-in, pairing links, payments, group squads
and owner tools ([ADR-0012](docs/adr/0012-private-chat-retired.md)). Bilingual UA/EN.

**It can run within free-tier quotas at low volume** — Cloudflare Workers + D1 for compute and
storage, and an AI fallback chain that reaches Cloudflare Workers AI, which needs no API key.
Actual operator costs depend on account plans, usage, and optional AI providers.

**Landing page:** [sanych44474.github.io/trix](https://sanych44474.github.io/trix/)

## What it can do

**200 functions across 11 areas**, one per line in the
[feature catalog](docs/features.md); what changed in each release is in the
[release notes](docs/release-notes.md). The short version:

| Area | Highlights |
|---|---|
| Training plan (34) | Split around your days, equipment and injuries — and kept inside your equipment; honest starting weights (pick by feel, or from your stated lifts); sets, weights, RPE/RIR, rest, tempo; supersets; self-balancing plans and one-tap fixes; a day swap when muscles aren't recovered; weekly progression, plateau detection, level-ups; cardio counted as load; "not my gym today" |
| Workout logging (28) | Mini App logger with one-tap "as planned", technique pictures and steps, AI form check from a video, swaps it remembers, rest timer with a Telegram push, drafts synced across devices, measured session length, Telegram's native button, Strava import; or log by text / voice in chat |
| Nutrition (14) | Macros from text or a meal photo, Open Food Facts search, adaptive calories, AI meal plan, aisle-sorted shopping list |
| Body & recovery (15) | Weight, measurements, body-fat estimate, goal forecast, water, steps, wellbeing check-in and readiness, progress photos, opt-in cycle tracking |
| Motivation & community (21) | XP, levels, streaks with freezes, 26 badges, weekly quests, a monthly seasonal challenge, a weekly muscle-balance score, records with e1RM charts, leaderboards, challenges, buddy duels, group-chat squads, share to Telegram stories |
| Trainer tools (24) | Invite link, request inbox and waitlist, client cards, per-client plan editor, templates, broadcasts, traffic-light digest, at-risk alerts, schedule and payments |
| Reminders (13) | Timezone-aware and fitted to when you train, evening checklist, weekly digests, a dedicated first-14-days arc |
| Onboarding (12), Mini App (21), Owner (11), Safeguards (7) | Button interview, instant plan; app with an exercise library (750 with pictures), a per-muscle body map (also inside the workout), recovery map and 12-week muscle trends, calendar, light/dark/high-contrast/red themes, home-screen shortcut, export and voluntary Stars support; owner console with retention by signup week; idempotent saves, GDPR delete |

**Why it matters:** it is a coach, not a log. It writes the program, decides when to add weight,
and messages you first, inside the app you already use. Trainers get the tooling that usually
takes a CRM, a spreadsheet and a messenger. Users pay nothing; hosting and provider usage may
incur costs for the operator.

| | |
|---|---|
| Roles | solo athlete · trainer's client · trainer · owner |
| Surfaces | Telegram Mini App + Android app with Google, Telegram, and email login; the Telegram bot handles app sign-in, invite and pairing links, Telegram Stars payments, squads in group chats and owner tools (the private chat is retired, [ADR-0012](docs/adr/0012-private-chat-retired.md)) |
| Languages | Ukrainian, English (692 keys each in the bot catalogs, 1,420 each in the Mini App catalogs; parity enforced by the type checker) |
| Backend | OpenAPI 3.1 contract, versioned `/api/v2/*`, forward-only D1 migrations |
| Quality | TypeScript checks, lint, build, dependency audit, `node:test` and Workers-runtime suites in CI |
| User price | Free — no ads, no subscription |

## Architecture

```
Telegram ──webhook──▶ Worker.fetch ──▶ grammY ──▶ handlers ──▶ AI chain + Cloudflare D1
Mini App ──fetch─────▶ Worker.fetch ──▶ /api/v2/* (initData HMAC auth) ──┘
                      Worker.scheduled (cron) ──▶ outbox retries / rest timers / onboarding recovery / wakes the scheduler DOs
Durable Object alarms (user, squad, global) ──▶ reminders / nudges / reports
```

`apps/mini-app` (Preact + Vite) at `/app-v2` and its versioned REST seam at `/api/v2/*` are the
only Mini App surface now — `v2_*` D1 tables are the source of truth. `GET /app` is a small
static redirect to `/app-v2`. The retired vanilla-JS source was removed from the working tree;
its earlier version can be restored from Git history. The unversioned `/api/*` routes remain as
temporary aliases for already-loaded clients, with removal scheduled after 2026-12-31 if telemetry
shows no traffic. This is a UI rollback option, not a database rollback: migration 0089 dropped
the old tables. See [ADR-0006](docs/adr/0006-retire-legacy-app-shell.md),
[ADR-0009](docs/adr/0009-drop-legacy-tables.md), and the
[D1 recovery runbook](docs/runbooks/d1-recovery.md). All decisions are in [docs/adr/](docs/adr/); the recent
ones are [ADR-0014](docs/adr/0014-layering-covers-every-folder.md) (layering covers every folder),
[ADR-0015](docs/adr/0015-scheduler-runs-in-durable-objects.md) (the scheduler runs in Durable Objects) and
[ADR-0016](docs/adr/0016-progression-limits.md) (progression limits).

User and onboarding state live on the user row in D1 — no KV, no external session store.
In the bot, the few free-text answers it still accepts (owner announcements, price poll, feedback
replies) are routed by `user.session.mode` (`src/bot/textRoutes.ts`); inline keyboards carry their
state in `callback_data`. The Mini App shell is a single static asset served straight from Cloudflare's
edge, so opening the app costs no Worker invocation.

### AI chain

Every provider receives the **same input**, so falling back never loses the user's context.
Non-Gemini providers get the JSON schema injected into the prompt.

The provider order depends on the task tier (`chainFor` in `src/ai/index.ts`). A provider without a
key is left out, and Workers AI is left out when the day's neuron budget is spent.

<table>
<tr><th>Tier</th><th>Provider order</th><th>Used for</th></tr>
<tr><td>light</td><td>Workers AI, Groq, Gemini, OpenRouter</td><td>short, cheap calls</td></tr>
<tr><td>standard</td><td>Groq, Workers AI, Gemini, OpenRouter, Ollama</td><td>conversational kinds, fast JSON</td></tr>
<tr><td>heavy</td><td>OpenRouter, Gemini, Groq, Workers AI, Ollama (Ollama is skipped for translation)</td><td>plan generation, meal plans, translation</td></tr>
<tr><td>vision</td><td>OpenRouter, Gemini, Workers AI</td><td>meal photos</td></tr>
</table>

OpenRouter's free NVIDIA models lead the heavy and vision tiers by owner decision; when its free
daily quota is spent or a model returns 404, the chain falls through to Gemini. Groq has no vision
model, so images skip it. Groq Whisper also transcribes voice clips (`src/ai/groq.ts`).

Each Gemini model in the ladder is a separate quota bucket, so free-tier 429/503 storms fail
over instead of erroring. If every provider is down, the bot says so and preserves the state.

### Source layout

| Path | Responsibility |
|---|---|
| `apps/worker/index.ts` | Cloudflare deploy composition root; exports the Worker and Durable Objects |
| `src/index.ts` | Worker runtime implementation: `/webhook`, health checks, `/api/v2/*`, `/admin/*`, cron `scheduled` |
| `src/bot/router.ts` | Bot construction and the kept command registrations (`/start`, `/support`, `/paysupport`, owner tools) |
| `src/bot/` | grammY handlers that remain after ADR-0012: Open-app launcher gate, `/start` pairing payloads, app sign-in confirm, Stars payments, group squads, price poll, owner tools (about 1.7k lines) |
| `src/bot/owner.ts` | Owner admin: user cards, moderation, video overrides |
| `src/features/` | Shared use cases: `plan/`, `workout/`, `nutrition/`, `onboarding/`, `checkin/`, `coach/`, `exercise/`, `gamification/`, `squad/`, `trainer/`, `owner/`, `report/`, `export/`, `feedback/`, `strava/`, `support/`, `survey/`, `vacation/` |
| `src/durable/` | Scheduler Durable Objects: per user, per squad and global (ADR-0015), plus the wake helpers |
| `src/notify/` | The one door for messages to another person or from the background: notification outbox, deep links, app buttons |
| `src/schedulerJobs/` | Reminder blocks, weekly jobs and account-wide jobs that the Durable Objects and the cron call |
| `src/scheduler.ts` | The cron entry (outbox retries, rest timers, onboarding recovery, waking the scheduler Durable Objects) and the per-user reminder pass that the user Durable Object calls |
| `src/knowledge/` | Coach knowledge base: guide and document builders, R2 sync, retrieval |
| `src/contracts/` | Shared REST v2 contract primitives used by the Worker and the Mini App |
| `src/webapp/` | Mini App auth and versioned API handlers; static shell assets are built from `apps/mini-app/` |
| `apps/mini-app/` | Preact + Vite v2 Mini App shell and dark sports design system |
| `mobile/` | Hack Limits native app (Kotlin Multiplatform, Compose): Google, Telegram-confirm and email-code sign-in, FCM push |
| `apps/mini-app/src/train/` | Workout logger screen pieces: focus-mode exercise, its muscle figure, rest bar, save dock, summary, history, `useSession` (rest timer + session clock) |
| `apps/mini-app/src/logic/` | **Pure**, unit-tested client logic: logger state and draft reconciliation, saved-log hydration, rest timing |
| `src/adapters/` | Infrastructure: `d1/` (the `v2_*` data model), `telegram/` (raw Bot API, keyboards, setup), `r2/` (photos, story media), `fcm/` (push), `rateLimit/`, `monitoring/` (Healthchecks), `youtube/` |
| `packages/contracts/` | OpenAPI 3.1 contract for `/api/v2/*` |
| `src/domain/` | **Pure**, unit-tested logic: progression, records, analysis, standards, plan bank |
| `src/ai/` | Orchestrator + provider clients (shared `http.ts`) + prompts + nutrition DB |
| `src/render/telegramText.ts` | HTML + chart rendering for Telegram messages |
| `src/locales/` | `en` / `uk` catalogs, `t()` with HTML escaping, `cleanAi()` sanitizer |
| `migrations/` | Forward-only D1 migrations |

## Quickstart — run your own bot

Prerequisites: Node 22+, a Cloudflare account (free plan is enough), and a Telegram bot token
from [@BotFather](https://t.me/BotFather).

```bash
git clone https://github.com/sanych44474/trix.git && cd trix
npm install
cp .dev.vars.example .dev.vars      # then fill it in — see Configuration below

# Create your own D1 database and paste the printed id into wrangler.toml
npx wrangler d1 create trix

npx wrangler d1 migrations apply trix --local
npm run dev
curl localhost:8787/health
```

`.dev.vars` is gitignored and overrides `[vars]` from `wrangler.toml` during `wrangler dev`,
so your bot's identity never has to be committed.

### Going live

```bash
# 1. Push the schema and the Worker
npx wrangler d1 migrations apply trix --remote
npm run deploy

# 2. Store secrets in Cloudflare (once each)
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put ADMIN_SECRET
# optional: GROQ_API_KEY, OPENROUTER_API_KEY, OLLAMA_API_KEY, YOUTUBE_API_KEY, USDA_FDC_API_KEY,
#           HEALTHCHECK_PING_URL

# 3. Register the webhook against the deployed Worker (once per bot). The command menu, profile
#    texts and menu button are applied by the Worker itself after each deploy
#    (src/adapters/telegram/setup.ts; bump TELEGRAM_SETUP_VERSION when you change them).
node scripts/setup-telegram.mjs

# 4. Claim the owner role by sending /admin <ADMIN_SECRET> to your bot
```

Then post-deploy smoke-test it: `node scripts/smoke.mjs https://<your-worker>.workers.dev`.

## Configuration

Nothing in this repository identifies a particular deployment — every value below is either a
placeholder in `wrangler.toml` or a secret.

### Deployment identity (`[vars]` in `wrangler.toml`, or `.dev.vars` locally)

| Variable | Required | Purpose |
|---|---|---|
| `BOT_USERNAME` | yes | Your bot's `@username` without the `@`. Builds `t.me/…` invite and share links. |
| `BOT_ID` | no | Numeric bot id. With `BOT_USERNAME` it lets the Worker skip a `getMe` call on every webhook. |
| `BOT_NAME` | no | Display name used in the preset `botInfo`. |
| `WORKER_URL` | no | Public origin of the deployed Worker. Enables the Mini App buttons; leave empty in local dev to hide them (there's no URL yet to link to). |
| `ALLOW_DEBUG_USER` | no | Local-dev-only. Set to `1` in `.dev.vars` to unlock the `?debugUser=` Mini App auth bypass. **Never** set in a deployed environment — it is a full auth bypass, not tied to `WORKER_URL` on purpose so a blank deploy-time variable can't reopen it. |
| `V2_APP_ENABLED` | no | Selects `/app-v2` in bot buttons when set to `1` (the committed default). `0` points buttons at `/app`, which now just redirects straight back to `/app-v2` — the legacy shell it used to serve is retired, so this no longer gives a distinct fallback UI. |

`account_id` is deliberately **not** committed — wrangler reads `CLOUDFLARE_ACCOUNT_ID` from
the environment. `database_id` in `wrangler.toml` is a placeholder you replace with your own.

### Secrets (`wrangler secret put`, mirrored in `.dev.vars` for local dev)

| Secret | Required | Purpose |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | yes | Bot token from @BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | yes | Random string, verified as `X-Telegram-Bot-Api-Secret-Token` |
| `ADMIN_SECRET` | yes | Pass-phrase for `/admin` and the `/admin/*` HTTP routes |
| `GEMINI_API_KEY` | recommended | Comma-separated keys allowed — multiplies the free-tier quota |
| `GROQ_API_KEY` | optional | Groq fallback + Whisper voice transcription |
| `OPENROUTER_API_KEY` | optional | `:free` model fallback (text + vision) |
| `OLLAMA_API_KEY` | optional | Ollama Cloud text-only fallback |
| `YOUTUBE_API_KEY` | optional | Exercise-technique shorts (cache-first) |
| `USDA_FDC_API_KEY` | optional | Raises the nutrition-lookup limit above the shared `DEMO_KEY` |
| `EXERCISES_API_KEY` | optional | Used only by `scripts/seed-exercises.mjs`, never at runtime |
| `HEALTHCHECK_PING_URL` | optional | External cron monitoring. Create a free check at healthchecks.io with **Period 5 minutes, Grace 10 minutes** and paste its ping URL (`https://hc-ping.com/<uuid>`). The cron pings it every 5 minutes and pings `/fail` when a run throws, so you get an alert if the cron stops or keeps failing. Unset = off. |
| `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` | optional | Strava cardio import. Create an API app at strava.com/settings/api and set its **Authorization Callback Domain** to your Worker's domain (the callback is `<WORKER_URL>/strava/callback`). Unset = the Strava card is hidden. |
| `GOOGLE_CLIENT_ID` | optional | Google OAuth Web client ID used to validate Android Credential Manager ID tokens. Create a Web application OAuth client in Google Cloud Console and store the ID with `npx wrangler secret put GOOGLE_CLIENT_ID`. |

Telegram Stars support needs no secret, but the webhook must receive `pre_checkout_query`
updates: re-run `node scripts/setup-telegram.mjs` once after deploying this version.

The native app (`mobile/`) signs in with Google, a Telegram bot confirmation (the bot shows the same
4-digit code as the app and waits for a tap on Confirm), or an email code. Telegram login uses the
configured `BOT_USERNAME`; Google uses `GOOGLE_CLIENT_ID`; email uses `RESEND_API_KEY`,
`AUTH_EMAIL_FROM` and `AUTH_SECRET`; push uses the `FCM_SERVICE_ACCOUNT` secret. Apply migrations
`0098`–`0102` in order before deploying these routes. See [`mobile/README.md`](mobile/README.md)
for provider setup and the build steps.

D1 and Workers AI need no secret — they are bound via `[[d1_databases]]` and `[ai]`.

Owner broadcasts (release notes, announcements) go through Cloudflare Queues: `trix-broadcast`
and its dead-letter queue `trix-broadcast-dlq`. The deploy workflow creates both if they are
missing, which needs the **Queues: Edit** permission on `CLOUDFLARE_API_TOKEN`. For a manual
deploy, run `npx wrangler queues create trix-broadcast` and `npx wrangler queues create
trix-broadcast-dlq` once.

Model choices (`GEMINI_MODEL`, `GROQ_MODEL`, `OPENROUTER_MODEL`, fallback ladders, …) are
non-secret `[vars]` in `wrangler.toml`; adjust them without touching code.

### Cloudflare API token permissions

For `wrangler deploy` + D1 against `*.workers.dev`:

- Account → **Workers Scripts: Edit**
- Account → **D1: Edit**
- Account → **Workers AI: Edit**
- Account → **Account Settings: Read**
- User → **User Details: Read**
- *(optional)* Account → **Workers Tail: Read** — for `wrangler tail`

## Development

```bash
npm run dev         # wrangler dev (.dev.vars + local D1)
npm run typecheck   # tsc --noEmit
npm run typecheck:webapp
npm run build:webapp:v2
npm test            # node --test unit/integration tests
npm run test:workers # vitest in the Workers runtime (workerd)
npm run deploy      # build the Mini App shell + wrangler deploy
npm run tail        # stream live Worker logs
npm run lint        # Biome, warnings are errors
npm run generate:contracts  # regenerate packages/contracts/generated.ts from the OpenAPI file
npm run types       # wrangler types (regenerate the Worker binding types)
npm run verify-schema  # check the D1 schema against the migrations
npm run smoke       # post-deploy smoke checks
npm run backup:d1   # back up the D1 database
npm run check:ai-models  # check the configured AI model names against the providers
npm run eval:coach  # run the coach evaluation script
```

`npm install` runs `postinstall`, which runs `wrangler types` and `npm run generate:contracts`.

Both `npm run typecheck` and `npm test` must be green before anything ships — CI enforces it on
every pull request. See [CONTRIBUTING.md](CONTRIBUTING.md) for the conventions that are easy to
trip over (bilingual catalog parity, migration rules, AI text sanitizing).

### Deployment pipeline

Pushing to `main` runs CI, then queues a deploy that waits for a manual approval in the
`production` GitHub Environment before it touches Cloudflare. Configure it with:

- **Environment secrets** (`production`): `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `D1_DATABASE_ID`
- **Repository variables**: `WORKER_URL`, `BOT_USERNAME`, and optionally `BOT_ID`, `BOT_NAME`

`ALLOW_DEBUG_USER` is deliberately **not** among the deploy-time variables above: the committed
`wrangler.toml` default (`"0"`) ships to production unchanged, and it is only ever set to `"1"` in
a gitignored local `.dev.vars`.

The workflows in `.github/workflows/`:

<table>
<tr><th>Workflow</th><th>What it does</th><th>When it runs</th></tr>
<tr><td>CI (<code>ci.yml</code>)</td><td>Typechecks, lint, Mini App build, dependency audit, <code>node:test</code> and Workers-runtime tests</td><td>Every pull request; also called by Deploy</td></tr>
<tr><td>Deploy (<code>deploy.yml</code>)</td><td>Runs CI, then deploys to Cloudflare after manual approval in the <code>production</code> environment</td><td>Push to <code>main</code>; manual</td></tr>
<tr><td>Android release (<code>android-release.yml</code>)</td><td>Builds the signed APK and publishes it for self-update</td><td>Called by Deploy after a Worker deploy; manual</td></tr>
<tr><td>Mobile (<code>mobile.yml</code>)</td><td>Android unit tests, lint and a debug APK build</td><td>Pull requests that touch <code>mobile/</code>; manual</td></tr>
<tr><td>CodeQL (<code>codeql.yml</code>)</td><td>Static security analysis</td><td>Push to and pull requests against <code>main</code>; weekly (Monday)</td></tr>
<tr><td>Secret scan (<code>secret-scan.yml</code>)</td><td>Scans the checked-out tree for credentials</td><td>Push to <code>main</code>; every pull request</td></tr>
</table>

Worker secrets set with `wrangler secret put` survive deploys, so CI never needs them.

## Security

Never commit `.dev.vars`, API tokens, or database dumps containing real user rows. To report a
vulnerability, see [SECURITY.md](SECURITY.md) — please use a private advisory rather than a
public issue.

## License

[MIT](LICENSE).
