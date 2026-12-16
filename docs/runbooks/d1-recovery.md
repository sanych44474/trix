# Runbook: D1 recovery

**Owner:** repository maintainers  
**Last reviewed:** 2026-10-19  
**On-call:** no rotation is configured in this repository

## Service overview

The Telegram bot and Mini App use Cloudflare D1 through the `DB` binding in `wrangler.toml`.
The current application reads and writes the normalized `v2_*` tables. Migration
[`0089_drop_legacy_tables.sql`](../../migrations/0089_drop_legacy_tables.sql) removed 55
pre-v2 tables that held stale copies. A Worker rollback does not restore those tables or their
contents.

The deploy workflow applies D1 migrations before deploying the Worker. The repository also has
[`backup-d1.mjs`](../../scripts/backup-d1.mjs), which creates a manual SQL export, and
[`verify-schema.mjs`](../../scripts/verify-schema.mjs), which checks the live schema against the
migration files.

## Recovery objectives and dependencies

- D1 availability is checked by `GET /health/db`; it returns `200` and `{"ok":true}` when a
  read-only database ping succeeds.
- The schema must include every table and added column expected by the current migration set.
- Time Travel provides point-in-time restore. Cloudflare documents a seven-day window on Workers
  Free and a 30-day window on Workers Paid. Confirm the database backend and account plan before
  choosing a recovery point. See [Cloudflare's Time Travel documentation](https://developers.cloudflare.com/d1/reference/time-travel/).
- `backup-d1.mjs --remote` is a manual export to `backups/`. It is a plain SQL file containing
  personal data; the folder is gitignored, but the file is not encrypted and is not copied offsite
  by the script. Protect it as production data.
- Scheduled backup: see "Scheduled backups" below. Proposed objectives, for the owner to
  confirm: RPO 24 hours (nightly export) and RTO 4 hours (download, decrypt, local check, approved
  restore). Time Travel gives a finer recovery point inside its window.

## Scheduled backups

- **Schedule:** [`d1-backup.yml`](../../.github/workflows/d1-backup.yml) runs nightly at 02:30 UTC
  and on manual dispatch.
- **What it does:** `wrangler d1 export trix --remote` (read-only), gzip, then GnuPG symmetric
  AES256 encryption with the `BACKUP_PASSPHRASE` secret. Only the `.sql.gz.gpg` file is uploaded as
  the GitHub Actions artifact `d1-backup-<run id>`, kept 30 days. The repository is public, so a
  plaintext dump must never be uploaded.
- **Restore check on every run:** the job decrypts its own encrypted copy, imports it into a local
  D1 and runs `node scripts/verify-schema.mjs --local`. Production is not touched. A failing run
  means the backup should not be trusted; GitHub emails the repository owner about failed
  scheduled runs.
- **Uptime probe:** [`uptime.yml`](../../.github/workflows/uptime.yml) calls `/health` and
  `/health/db` every 15 minutes (3 tries, 20 s apart). A failed run emails the owner through
  GitHub, a channel independent of the Worker and the Telegram bot. GitHub disables scheduled
  workflows after 60 days without repository activity; re-enable them if that happens.

### Secrets and variables the owner must add

Create the GitHub environment `backup` (no required reviewers; do not reuse `production`, whose
reviewer would block every nightly run):

<table>
<tr><td><code>CLOUDFLARE_API_TOKEN</code></td><td>Secret in <code>backup</code>. A token limited to D1 read/export on this account, not the deploy token.</td></tr>
<tr><td><code>CLOUDFLARE_ACCOUNT_ID</code></td><td>Secret in <code>backup</code>.</td></tr>
<tr><td><code>D1_DATABASE_ID</code></td><td>Secret in <code>backup</code>, same value as in <code>production</code>.</td></tr>
<tr><td><code>BACKUP_PASSPHRASE</code></td><td>Secret in <code>backup</code>. A long random passphrase. Also store it in a password manager outside GitHub: without it the backups cannot be read.</td></tr>
<tr><td><code>WORKER_URL</code></td><td>Variable at repository level (or in <code>backup</code>); used by the config step and by <code>uptime.yml</code>, which can only read repository-level variables.</td></tr>
</table>

### Download, decrypt and restore

1. Download the artifact `d1-backup-<run id>` from the workflow run page (Actions, D1 backup), or
   with `gh run download <run id> -n d1-backup-<run id>`.
2. Decrypt and decompress:

   ```bash
   gpg --decrypt --output trix.sql.gz trix-d1-<run id>.sql.gz.gpg   # prompts for BACKUP_PASSPHRASE
   gunzip trix.sql.gz
   ```

3. Local first: import into a fresh local D1 and check it.

   ```bash
   npx wrangler d1 execute trix --local --persist-to .wrangler/restore-state --file trix.sql
   ```

   Then run `node scripts/verify-schema.mjs --local` against the same state (default state
   directory: omit `--persist-to` in both commands).
4. Production: only through the approval-gated steps in "Disaster recovery" below. The decrypted
   file contains personal data; delete it when done.

### Local SQL import sanity check

This isolated check validates Wrangler's local SQL-file import path with synthetic data. It does
not validate a production export, the full application schema, or Cloudflare Time Travel:

```bash
npx wrangler d1 execute trix --local --persist-to .wrangler/restore-drill-state --file scripts/fixtures/d1-restore-drill.sql
npx wrangler d1 execute trix --local --persist-to .wrangler/restore-drill-state --json --command "SELECT id, value FROM restore_drill"
```

The expected row is `1, snapshot-import-ok`. Use a fresh `--persist-to` directory for each run.
The production recovery exercise remains separate because it mutates the live database.

## Common alerts and remediation

### `GET /health/db` returns 500 or `{ "ok": false }`

1. Check Cloudflare Worker and D1 status, then inspect the Worker logs for the `health_db` error.
2. Run `node scripts/verify-schema.mjs --remote` to identify missing tables or columns.
3. Do not run a production migration or restore until the deployed Worker version and migration
   history are understood. Both operations change production state.

### The Worker fails after a D1 migration

1. Record the deployed Worker version, the failed migration, and the last successful migration.
2. Check whether the deploy workflow applied the migration before the Worker deployment.
3. Prefer a forward fix when the migration completed and data is intact. Use point-in-time restore
   only when the data or schema cannot be recovered by a forward change.
4. Do not assume that deploying an older Worker is safe against the current schema.

### Rows were deleted or corrupted

Follow the disaster recovery procedure below. A Time Travel restore overwrites the live database
in place, cancels in-flight queries, and discards writes after the selected point. Cloudflare
returns the previous bookmark so a mistaken restore can be undone.

## Escalation path

Treat any production restore as an incident. Record the affected time range, expected lost writes,
chosen bookmark, Worker version, and validation results. The project rule in `CLAUDE.md` requires
explicit per-session approval before live D1 mutations. Do not use this runbook as that approval.

## Disaster recovery

### 1. Classify the failure

- **Mini App UI regression:** restore the required static UI files and build script from Git
  history, then keep the current `v2_*` schema and API. Do not restore D1 for a UI-only rollback.
- **Application regression:** select a Worker revision compatible with the current `v2_*` schema.
  Do not roll back schema by default.
- **D1 data or schema corruption:** continue with the in-place restore steps below.

### 2. Capture the current recovery state

Before a production restore, obtain the required approval, then export the current database:

```bash
node scripts/backup-d1.mjs --remote
```

Keep the generated SQL file protected, encrypt it before moving it off the machine, and record its
filename. Do not commit or attach it to an issue. If this export fails, stop and include that fact
in the incident record.

Inspect the current bookmark and the candidate recovery time in UTC:

```bash
npx wrangler d1 time-travel info trix
npx wrangler d1 time-travel info trix --timestamp="2026-10-19T12:00:00Z"
```

Replace the example timestamp with the incident's chosen recovery point. Confirm that it falls
within the account's Time Travel window and that the target state matches the selected Worker
revision.

### 3. Restore only after explicit approval

This command overwrites the production database in place. Replace the example timestamp with the
approved recovery point; keep its timezone explicit:

```bash
npx wrangler d1 time-travel restore trix --timestamp="2026-10-19T12:00:00Z"
```

Record both the restored bookmark and the previous bookmark printed by Wrangler. The previous
bookmark is the recovery path if this restore selected the wrong point.

### 4. Validate before normal operation

Check the schema and application health:

```bash
node scripts/verify-schema.mjs --remote
node scripts/smoke.mjs "https://YOUR_WORKER.workers.dev"
```

Replace the Worker URL with the `WORKER_URL` value in the production environment or the Worker
URL shown in Cloudflare. Confirm `/health`, `/health/db`, Mini App auth rejection, and the current
static app bundle in the smoke output.

If schema verification reports missing objects, or the restored timestamp predates a destructive
migration, stop before resuming normal traffic or applying pending migrations. In particular,
reapplying migration 0089 drops the pre-v2 tables again. Compare the restored migration tracker,
the selected Worker revision, and the required data before deciding on a forward migration or
another restore.

### 5. Close the incident

Record the selected and previous bookmarks, data-loss window, schema-check output, smoke result,
and follow-up changes. Protect or securely delete the exported SQL file according to the
incident's data-handling requirements.
