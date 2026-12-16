// Expand/contract rule for D1 migrations (CONTRIBUTING.md, "Database migrations").
// deploy.yml applies migrations BEFORE `wrangler deploy`, and Android users keep old APKs, so for
// a while the OLD Worker runs against the NEW schema. A migration that removes or narrows
// something the old code uses breaks production in that window. Destructive steps are therefore
// the SECOND release of a change and must say so with `-- contract-step: <reason>`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

/** Migrations numbered above this are checked; earlier ones are history. */
const FIRST_CHECKED = 111;

const stripComments = (sql: string): string => sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");

function hasContractMarker(sql: string): boolean {
  return /^[ \t]*--[ \t]*contract-step:[ \t]*\S/m.test(sql);
}

/** Returns one message per unsafe statement; empty when the file is safe or carries the marker. */
function unsafeStatements(sql: string): string[] {
  if (hasContractMarker(sql)) return [];
  const found: string[] = [];
  const body = stripComments(sql);
  for (const stmt of body.split(";")) {
    const s = stmt.replace(/\s+/g, " ").trim();
    if (!s) continue;
    if (/^DROP TABLE\b/i.test(s)) found.push(`DROP TABLE: ${s}`);
    else if (/^ALTER TABLE\b.*\bDROP COLUMN\b/i.test(s)) found.push(`DROP COLUMN: ${s}`);
    else if (/^ALTER TABLE\b.*\bRENAME\b/i.test(s)) found.push(`RENAME: ${s}`);
    else if (/^ALTER TABLE\b.*\bADD COLUMN\b.*\bNOT NULL\b/i.test(s) && !/\bDEFAULT\b/i.test(s)) {
      found.push(`ADD COLUMN NOT NULL without DEFAULT (old Worker inserts would fail): ${s}`);
    }
  }
  return found;
}

function checkMigrations(files: { name: string; sql: string }[]): string[] {
  const problems: string[] = [];
  for (const f of files) {
    const n = Number.parseInt(f.name, 10);
    if (!Number.isFinite(n) || n < FIRST_CHECKED) continue;
    for (const p of unsafeStatements(f.sql)) problems.push(`${f.name}: ${p}`);
  }
  return problems;
}

test("every migration after 0110 is expand-only unless marked contract-step", () => {
  const dir = new URL("../migrations/", import.meta.url);
  const files = readdirSync(dir)
    .filter((n) => n.endsWith(".sql"))
    .map((name) => ({ name, sql: readFileSync(new URL(name, dir), "utf8") }));
  assert.deepEqual(
    checkMigrations(files),
    [],
    "Destructive migration without a `-- contract-step: <reason>` marker. Ship the expand step first, remove the old code, then contract.",
  );
});

test("the checker flags DROP TABLE, DROP COLUMN, RENAME and NOT NULL without DEFAULT", () => {
  const bad: Record<string, string> = {
    "0200_a.sql": "DROP TABLE v2_old;",
    "0201_b.sql": "ALTER TABLE v2_accounts DROP COLUMN legacy;",
    "0202_c.sql": "ALTER TABLE v2_accounts RENAME TO v2_users;",
    "0203_d.sql": "ALTER TABLE v2_accounts RENAME COLUMN a TO b;",
    "0204_e.sql": "alter table v2_accounts\n  add column x TEXT NOT NULL;",
    "0205_f.sql": "-- DROP TABLE in a comment is fine\nCREATE TABLE t (id INTEGER);\nDROP TABLE t;",
  };
  const problems = checkMigrations(Object.entries(bad).map(([name, sql]) => ({ name, sql })));
  assert.equal(problems.length, 6, problems.join("\n"));
});

test("the checker accepts expand steps, the contract marker, and history", () => {
  const ok = [
    { name: "0200_a.sql", sql: "CREATE TABLE t (id INTEGER);\nALTER TABLE v2_accounts ADD COLUMN x TEXT;\nALTER TABLE v2_accounts ADD COLUMN y INTEGER NOT NULL DEFAULT 0;\nCREATE INDEX i ON t(id);" },
    { name: "0201_b.sql", sql: "-- contract-step: loggedBy reader removed in release 2026.12\nALTER TABLE v2_workout_sessions DROP COLUMN loggedBy;" },
    { name: "0108_drop_old.sql", sql: "DROP TABLE v2_scheduler_dryrun_log;" },
  ];
  assert.deepEqual(checkMigrations(ok), []);
  assert.equal(hasContractMarker("-- contract-step:\nDROP TABLE t;"), false, "a marker needs a reason");
});
