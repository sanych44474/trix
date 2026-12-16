// [env.staging] in wrangler.toml must stay a faithful, isolated copy of production: wrangler does
// not inherit vars or bindings, so a var added only at the top level would be silently missing on
// staging, and a resource name copied by mistake would point staging at production data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
const at = toml.search(/^\[\[?env\.staging\b/m);
const prod = toml.slice(0, at);
const stg = toml.slice(at);

const keysOfTable = (text: string, header: string): string[] => {
  const m = text.match(new RegExp(`^\\[${header.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&")}\\]\\s*$([\\s\\S]*?)(?=^\\[|(?![\\s\\S]))`, "m"));
  assert.ok(m, `missing [${header}]`);
  return [...m[1].matchAll(/^([A-Z][A-Z0-9_]*)\s*=/gm)].map((x) => x[1]).sort();
};
const all = (text: string, re: RegExp): string[] => [...text.matchAll(re)].map((m) => m[1]);

test("staging section exists, comes last, and has its own Worker name", () => {
  assert.ok(at > 0);
  assert.match(stg, /^name = "trix-staging"$/m);
  assert.doesNotMatch(stg, /^\[(?!\[?env\.staging)/m, "everything after the first [env.staging header must be staging");
});

test("staging declares exactly the same var names as production", () => {
  assert.deepEqual(keysOfTable(stg, "env.staging.vars"), keysOfTable(prod, "vars"));
});

test("staging declares the same bindings as production, minus the optional knowledge base", () => {
  const norm = (t: string, p: string) => all(t, new RegExp(`^${p}binding = "(\\w+)"`, "gm")).sort();
  const prodBindings = norm(prod, "").filter((b) => b !== "KB" && b !== "KNOWLEDGE");
  assert.deepEqual(norm(stg, ""), prodBindings);
  assert.deepEqual(all(stg, /^\[env\.staging\.exports\.(\w+)\]/gm).sort(), all(prod, /^\[exports\.(\w+)\]/gm).sort());
  assert.deepEqual(all(stg, /^name = "(\w+_SCHEDULER)"/gm).sort(), all(prod, /^name = "(\w+_SCHEDULER)"/gm).sort());
  assert.deepEqual(
    all(stg, /^name = "(RL_\w+)"/gm).sort(),
    all(prod, /^name = "(RL_\w+)"/gm).sort(),
  );
});

test("staging shares no data resource with production", () => {
  const names = (t: string) => [
    ...all(t, /^database_name = "([^"]+)"/gm),
    ...all(t, /^bucket_name = "([^"]+)"/gm),
    ...all(t, /^queue = "([^"]+)"/gm),
    ...all(t, /^dead_letter_queue = "([^"]+)"/gm),
    ...all(t, /^dataset = "([^"]+)"/gm),
    ...all(t, /^namespace_id = "([^"]+)"/gm),
  ];
  const p = new Set(names(prod));
  const shared = names(stg).filter((n) => p.has(n));
  assert.deepEqual(shared, [], `staging reuses production resources: ${shared.join(", ")}`);
  assert.doesNotMatch(stg, /\[\[?env\.staging\.ai_search\]\]/, "staging must not bind the production AI Search instance");
});

test("staging keeps the placeholders that the wrangler-config action replaces", () => {
  assert.match(stg, /^database_id = "00000000-0000-0000-0000-000000000000"$/m);
  assert.match(stg, /^WORKER_URL = ""$/m);
  assert.match(stg, /^ALLOW_DEBUG_USER = "0"$/m);
});
