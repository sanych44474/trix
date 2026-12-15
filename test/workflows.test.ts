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
