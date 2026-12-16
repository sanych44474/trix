# Contributing to trix

Thanks for taking an interest. This file covers the conventions that are genuinely easy to trip
over — the rest is ordinary TypeScript.

## Getting set up

```bash
npm install
cp .dev.vars.example .dev.vars          # fill in at least TELEGRAM_BOT_TOKEN
npx wrangler d1 migrations apply trix --local
npm run dev
```

You do not need a Cloudflare account to work on the pure domain logic or to run the tests —
only to run the Worker itself.

## Checks before every push

```bash
npx tsc --noEmit          # Worker typecheck
npm run typecheck:webapp  # Mini App typecheck
npm run lint              # Biome, warnings are errors
npm test                  # node:test
npm run test:workers      # vitest in the Workers runtime (real D1)
npm run build:webapp:all  # when apps/mini-app or src/webapp changed
```

CI runs all of these on every PR (plus a dependency audit), and a CodeQL scan runs alongside.
Please run them locally first. The test suite takes about 1 minute in CI and about 6 minutes on a
laptop.

## Conventions that will bite you

**Locale catalogs must stay in sync.** The `Dict` type is derived from `src/locales/en.ts`, and
`uk.ts` must satisfy it; the Mini App's own catalog (`apps/mini-app/src/i18n/en.ts` and `uk.ts`) types `uk` as
`Record<keyof typeof en, string>` the same way. Every new string key has to be added to **both**
languages or the typecheck fails. That failure is the feature, not an obstacle.

**Telegram has no tables.** Markdown tables and HTML `<table>` do not render in a Telegram
message. The only table-like option is a monospace `<pre>` block with space-aligned columns.

**Run AI-authored display text through `cleanAi()`** (`src/locales/i18n.ts`), on both write and
render. Models sometimes emit LaTeX such as `\times`; in JSON `\t` parses to a literal tab and
leaves `"imes"` in the user's plan.

**Never put a literal control character in source.** Use ASCII escapes in regexes
(`/\times/`, `/[\x00-\x1F]/`). A literal NUL byte makes the file read as binary and breaks
tooling.

**Call `env.AI.run(...)` on the binding object.** Destructuring it throws
`Cannot set properties of undefined`.

**Keep new logic in `src/domain/` pure and unit-tested.** That directory holds the parsing,
progression, scoring and analysis math, and it is the part of the codebase that is cheap to
test and reason about. Handlers should orchestrate; domain modules should compute.

## Database migrations

Migrations are forward-only and live in `migrations/`, numbered sequentially:

```bash
npx wrangler d1 migrations apply trix --local     # dev
npx wrangler d1 migrations apply trix --remote    # production
```

- **One number per migration.** Duplicate prefixes break the apply order.
- **Only real schema changes belong in `migrations/`.** A one-off data patch left there *will*
  be executed by the next `migrations apply` against production. Put those in `scripts/` —
  `scripts/patch_*.sql` is gitignored because such files tend to contain real user rows.
- Verify a schema change afterwards with `pragma_table_info(...)` or `sqlite_master`.
- **Expand, then contract.** `deploy.yml` applies migrations before `wrangler deploy`, and Android
  users keep old APKs, so the previous Worker runs against the new schema for a while (and the
  new Worker must tolerate rows written by the old one). A migration must therefore only *add*:
  new tables, new nullable columns or columns with a `DEFAULT`, new indexes. Removing or changing
  something is a second release, after no deployed code reads it any more.
- **`test/migration-safety.test.ts` enforces this** for every migration numbered above 0110: it
  fails on `DROP TABLE`, `DROP COLUMN`, any `RENAME`, and `ADD COLUMN ... NOT NULL` without a
  `DEFAULT`. The second release of an expand/contract change opts out with a comment in the file:
  `-- contract-step: <why this is safe now>`. The reason is required.
- **Staging.** Once enabled, every push to `main` migrates and deploys a separate staging Worker
  and D1 before the production approval step. See `docs/runbooks/staging.md`.

## Pull requests

- One goal per pull request. Unrelated changes bundled together are hard to review and harder
  to revert.
- Describe what changes for the user, not only what changes in the code.
- If you touch the plan, logging or nutrition flows, say how you exercised them — the apps have a
  lot of surface that unit tests do not reach.

## Commit messages

Conventional-commit prefixes are used throughout the history: `feat:`, `fix:`, `docs:`,
`chore:`, `refactor:`, `test:`, optionally scoped (`fix(cron): …`).

## Reporting bugs and asking for features

Use the issue templates. For anything security-related, follow [SECURITY.md](SECURITY.md) and
open a private advisory instead of an issue.
