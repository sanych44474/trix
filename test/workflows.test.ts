// The scheduled workflows run unattended against production data, so their safety properties are
// asserted on the YAML text: the backup is encrypted before upload, never plaintext, never gated by
// the production reviewer, and the shell steps fail fast.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name: string) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");

test("d1-backup encrypts before upload-artifact and uploads only the encrypted file", () => {
  const y = read("d1-backup.yml");
  const gpg = y.indexOf("--symmetric --cipher-algo AES256");
  const upload = y.indexOf("actions/upload-artifact@");
  assert.ok(gpg > 0, "gpg AES256 encryption step is missing");
  assert.ok(upload > gpg, "upload-artifact must come after the encryption step");
  assert.match(y, /retention-days: 30/);
  assert.match(y, /path: .*\.gpg\s*$/m, "artifact path must be the .gpg file only");
  assert.doesNotMatch(y, /path:.*\.sql(\.gz)?\s*$/m, "a plaintext dump must not be uploaded");
  assert.match(y, /schedule:\s*\n\s*- cron:/);
  assert.match(y, /workflow_dispatch:/);
  assert.match(y, /verify-schema\.mjs --local/, "restore check must verify the schema locally");
});

test("d1-backup uses the backup environment, not production, and has least-privilege permissions", () => {
  const y = read("d1-backup.yml");
  assert.match(y, /environment: backup\b/);
  assert.doesNotMatch(y, /environment:[^\n]*production/);
  assert.doesNotMatch(y, /name:\s*production\b/);
  assert.match(y, /^permissions:\s*\n\s+contents: read\s*$/m);
});

test("d1-backup never echoes the passphrase and pins actions by SHA", () => {
  const y = read("d1-backup.yml");
  assert.doesNotMatch(y, /echo[^\n]*\$\{?BACKUP_PASSPHRASE/);
  for (const m of y.matchAll(/^\s*uses:\s*(\S+)/gm)) {
    if (m[1].startsWith("./")) continue;
    assert.match(m[1], /@[0-9a-f]{40}$/, `action not pinned by SHA: ${m[1]}`);
  }
});

test("scheduled workflows use set -euo pipefail in every bash step", () => {
  for (const name of ["d1-backup.yml", "uptime.yml"]) {
    const y = read(name);
    const lines = y.split("\n");
    let found = 0;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(\s+)run: \|\s*$/);
      if (!m) continue;
      found++;
      const body: string[] = [];
      for (let j = i + 1; j < lines.length && (lines[j].trim() === "" || lines[j].startsWith(`${m[1]}  `)); j++) body.push(lines[j]);
      assert.match(body.join("\n"), /set -euo pipefail/, `${name}: step at line ${i + 1} lacks set -euo pipefail`);
    }
    assert.ok(found > 0, `${name}: no multi-line run steps found`);
  }
});

test("uptime probes /health and /health/db every 15 minutes with retries and no production environment", () => {
  const y = read("uptime.yml");
  assert.match(y, /cron: "\*\/15 \* \* \* \*"/);
  assert.match(y, /workflow_dispatch:/);
  assert.match(y, /\/health \/health\/db/);
  assert.match(y, /for attempt in 1 2 3/);
  assert.match(y, /sleep 20/);
  assert.match(y, /^permissions: \{\}\s*$/m);
  assert.doesNotMatch(y, /environment:/);
});

test("deploy: staging job is gated by STAGING_ENABLED and runs migrations, deploy and smoke in order", () => {
  const y = read("deploy.yml");
  const stagingJob = y.slice(y.indexOf("\n  staging:"), y.indexOf("\n  deploy:"));
  assert.match(stagingJob, /needs: test\b/);
  assert.match(stagingJob, /if: \$\{\{ vars\.STAGING_ENABLED == 'true' \}\}/);
  assert.match(stagingJob, /name: staging\b/);
  assert.doesNotMatch(stagingJob, /name: production/);
  const order = ["migrations apply trix-staging --remote --env staging", "wrangler deploy --env staging", "scripts/smoke.mjs"].map((s) => stagingJob.indexOf(s));
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], "migrate, deploy, smoke order");
  assert.match(stagingJob, /SMOKE_URL: \$\{\{ vars\.STAGING_WORKER_URL \}\}/);
});

test("deploy: production still runs when staging is skipped, and is blocked when staging fails", () => {
  const y = read("deploy.yml");
  const prodJob = y.slice(y.indexOf("\n  deploy:"), y.indexOf("\n  android:"));
  assert.match(prodJob, /needs: \[test, staging\]/);
  const cond = prodJob.match(/\n {4}if: \$\{\{ (.+) \}\}/)?.[1] ?? "";
  assert.match(cond, /!cancelled\(\)/);
  assert.match(cond, /needs\.test\.result == 'success'/);
  assert.match(cond, /needs\.staging\.result == 'success' \|\| needs\.staging\.result == 'skipped'/);
  assert.doesNotMatch(cond, /failure|always\(\)/);
  assert.match(prodJob, /name: production/);
  assert.match(prodJob, /migrations apply trix --remote\s*$/m);
});

test("deploy: every action is pinned by SHA and multi-line bash steps fail fast", () => {
  const y = read("deploy.yml");
  for (const m of y.matchAll(/^\s*uses:\s*(\S+)/gm)) {
    if (m[1].startsWith("./")) continue;
    assert.match(m[1], /@[0-9a-f]{40}$/, `action not pinned by SHA: ${m[1]}`);
  }
  const lines = y.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s+)run: \|\s*$/);
    if (!m) continue;
    const body: string[] = [];
    for (let j = i + 1; j < lines.length && (lines[j].trim() === "" || lines[j].startsWith(`${m[1]}  `)); j++) body.push(lines[j]);
    assert.match(body.join("\n"), /set -euo pipefail/, `deploy.yml: step at line ${i + 1} lacks set -euo pipefail`);
  }
});

test("deploy: the Android release still runs after production when staging was skipped", () => {
  const y = read("deploy.yml");
  const androidJob = y.slice(y.indexOf("\n  android:"));
  assert.match(androidJob, /needs: deploy/);
  // Without an explicit if, success() also checks deploy's skipped `staging` need and skips this job.
  assert.match(androidJob, /\n {4}if: \$\{\{ !cancelled\(\) && needs\.deploy\.result == 'success' \}\}/);
});

test("android release: the APK is mirrored to a GitHub Release after the tag, under one stable asset name", () => {
  const y = read("android-release.yml");
  const tagAt = y.indexOf("- name: Tag the released commit");
  const releaseAt = y.indexOf("- name: Attach the APK to a GitHub Release");
  assert.ok(tagAt > 0 && releaseAt > tagAt, "the release step comes after the tag step");
  const step = y.slice(releaseAt);
  // The landing page links to releases/latest/download/trix.apk, so the asset name must not change.
  assert.match(step, /trix\.apk/);
  assert.match(step, /gh release view/, "idempotent: an existing release is updated, not an error");
  assert.match(step, /--latest/);
  assert.match(step, /sha256sum/, "the checksum is published with the release");
  assert.match(step, /set -euo pipefail/);
});
