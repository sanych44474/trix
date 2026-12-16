# Runbook: staging environment

**Owner:** repository maintainers  
**Status:** code is in place and switched off. Nothing changes until the owner creates the
resources below and sets the repository variable `STAGING_ENABLED` to `true`.

## What it is

`wrangler.toml` has an `[env.staging]` section: a Worker named `trix-staging` with its own D1,
R2 bucket, broadcast queue and dead-letter queue, Durable Object namespaces, rate-limit
namespaces and Analytics Engine dataset. Wrangler does not inherit bindings or `vars` between
environments, so every one is declared again there, and `test/staging-config.test.ts` fails if
staging drifts from production or reuses a production resource name.

Left out on purpose: the AI Search binding (`KNOWLEDGE`) and the `KB` bucket. The code treats both as
optional, so staging does not touch production's AI Search instance or its monthly query budget.

`deploy.yml` runs `test`, then `staging` (only when `vars.STAGING_ENABLED == 'true'`), then
`deploy` (production, behind the `production` reviewer). Production runs when staging passed or
was skipped, and is blocked when staging failed. Staging steps: apply migrations to `trix-staging`,
create the queues if missing, `wrangler deploy --env staging`, smoke test against
`STAGING_WORKER_URL`.

Why it exists: migrations are applied to production before the Worker is deployed. Staging
rehearses that order on a real D1 first, so a migration that fails or a Worker that does not boot
is caught before anyone approves the production deploy. It does not replace the expand/contract
rule in `CONTRIBUTING.md`.

## What the owner must create

All of this is manual; Claude and CI do not create Cloudflare resources or GitHub secrets.

<table>
<tr><th>Where</th><th>Name</th><th>Notes</th></tr>
<tr><td>Cloudflare D1</td><td><code>trix-staging</code></td><td><code>npx wrangler d1 create trix-staging</code>; keep the printed id.</td></tr>
<tr><td>Cloudflare R2</td><td><code>trix-staging-photos</code></td><td>Progress-photo cache.</td></tr>
<tr><td>Cloudflare Queues</td><td><code>trix-staging-broadcast</code>, <code>trix-staging-broadcast-dlq</code></td><td>The staging job also creates them if they are missing (token needs Queues: Edit).</td></tr>
<tr><td>Telegram</td><td>A separate test bot</td><td>Never reuse the production bot token or webhook. Get its username, numeric id and display name from BotFather.</td></tr>
<tr><td>GitHub environment</td><td><code>staging</code></td><td>No required reviewers: it holds no real data.</td></tr>
<tr><td>Environment secret (<code>staging</code>)</td><td><code>STAGING_D1_DATABASE_ID</code></td><td>The id of <code>trix-staging</code>.</td></tr>
<tr><td>Environment secret (<code>staging</code>)</td><td><code>CLOUDFLARE_API_TOKEN</code>, <code>CLOUDFLARE_ACCOUNT_ID</code></td><td>Same scopes the production deploy needs (D1 edit, Workers, R2, Queues). A separate token is better than sharing the production one.</td></tr>
<tr><td>Repository variable</td><td><code>STAGING_WORKER_URL</code></td><td>For example <code>https://trix-staging.&lt;subdomain&gt;.workers.dev</code>. Used for <code>WORKER_URL</code> and the smoke test.</td></tr>
<tr><td>Repository variables</td><td><code>STAGING_BOT_USERNAME</code>, <code>STAGING_BOT_ID</code>, <code>STAGING_BOT_NAME</code></td><td>Identity of the test bot.</td></tr>
<tr><td>Repository variable (last)</td><td><code>STAGING_ENABLED</code> = <code>true</code></td><td>Set this only after everything above exists and the secrets below are put. Unset or any other value skips the staging job.</td></tr>
</table>

Worker secrets are per Worker, not shared with production. Put them on the staging Worker (the
Worker is created by the first deploy; deploy once, then add secrets, or run the first deploy
manually):

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN --env staging
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET --env staging
npx wrangler secret put ADMIN_SECRET --env staging
npx wrangler secret put AUTH_SECRET --env staging
# AI keys (GEMINI_API_KEY, GROQ_API_KEY, OLLAMA_API_KEY, OPENROUTER_API_KEY) and
# RESEND_API_KEY, YOUTUBE_API_KEY only if you want those paths exercised on staging.
```

Use values different from production, in particular `AUTH_SECRET`. Register the test bot's webhook
against `STAGING_WORKER_URL` with `scripts/setup-telegram.mjs` using the test bot's token.

## Seeding staging: no personal data

Do not import a production dump or a nightly backup into staging. Backups hold real user data
and staging has a looser access model (no reviewer, test bot, more people may read its logs).

- The schema comes from the migrations: the first staging deploy applies all of them to an empty D1.
- For data, use synthetic rows only: fixtures under `scripts/fixtures/` or a hand-written SQL file
  with made-up accounts, run with `npx wrangler d1 execute trix-staging --remote --env staging --file <file>`.
- Exercises and other reference data come from the seed scripts (for example
  `scripts/seed-exercises.mjs`), which contain no user data.
- To check that a migration works on realistic volume, restore the encrypted backup into a **local**
  D1 on your machine (see `docs/runbooks/d1-recovery.md`), not into the staging database.

## Migration rule that staging does not replace

The production Worker keeps serving traffic against the new schema between "Apply D1 migrations"
and "Deploy Worker", and Android users keep old APKs. Migrations after 0110 must be expand-only
(add tables, nullable or defaulted columns, indexes). `test/migration-safety.test.ts` fails on
`DROP TABLE`, `DROP COLUMN`, `RENAME` and `ADD COLUMN ... NOT NULL` without `DEFAULT`. The second
release of an expand/contract change adds `-- contract-step: <reason>` to the file. Staging
passing a destructive migration proves only that it applies, not that the old Worker survives it.

## Turning it off or rolling back

- Delete or set `STAGING_ENABLED` to anything but `true`: the job is skipped and production runs as before.
- Removing the environment later: delete the Worker, then the D1, R2 bucket and queues from the
  Cloudflare dashboard (manual, irreversible for the staging data only).
