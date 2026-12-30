// The Mini App size check (scripts/webappSize.mjs, ADR-0022) on a tiny fake build: which files count as
// "startup", that gzip sizes are summed, which lazy chunk is the biggest, and what a budget violation says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
// @ts-expect-error plain .mjs tooling module, no type declarations
import { measureWebapp, checkBudget, startupFiles } from "../scripts/webappSize.mjs";

const noise = (n: number) => Array.from({ length: n }, (_, i) => `v${(i * 2654435761) % 100003}`).join(",");

function fakeBuild() {
  const dir = mkdtempSync(join(tmpdir(), "webapp-size-"));
  mkdirSync(join(dir, "assets"));
  const files = { "index-a.js": noise(400), "uk-b.js": noise(300), "Big-c.js": noise(2000), "Small-d.js": noise(50), "index-e.css": ".a{color:red}".repeat(200) };
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, "assets", name), body);
  writeFileSync(
    join(dir, "index.html"),
    `<html><head>
      <script type="module" crossorigin src="/app-v2/assets/index-a.js"></script>
      <link rel="stylesheet" crossorigin href="/app-v2/assets/index-e.css">
      <link rel="modulepreload" crossorigin href="/app-v2/assets/uk-b.js">
    </head></html>`,
  );
  return { dir, files };
}

test("startup files are the entry script, its preloads and its stylesheets, not the lazy chunks", () => {
  const { dir } = fakeBuild();
  const html = `<link rel="icon" href="/app-v2/favicon.svg">` + readFileSync(join(dir, "index.html"), "utf8");
  assert.deepEqual(startupFiles(html), { js: ["assets/index-a.js", "assets/uk-b.js"], css: ["assets/index-e.css"] });
});

test("sizes add up the startup files' gzip bytes and find the biggest lazy chunk", () => {
  const { dir, files } = fakeBuild();
  const m = measureWebapp(dir);
  const gz = (s: string) => gzipSync(Buffer.from(s)).length;
  assert.equal(m.startupJs.gzip, gz(files["index-a.js"]) + gz(files["uk-b.js"]));
  assert.equal(m.startupCss.gzip, gz(files["index-e.css"]));
  assert.equal(m.largestLazyChunk.file, "Big-c.js");
  assert.equal(m.largestLazyChunk.gzip, gz(files["Big-c.js"]));
});

test("a budget violation names the file group, the size and the limit; a fitting build is silent", () => {
  const { dir } = fakeBuild();
  const m = measureWebapp(dir);
  const roomy = { startupJsGzip: m.startupJs.gzip, startupCssGzip: m.startupCss.gzip, largestLazyChunkGzip: m.largestLazyChunk.gzip };
  assert.deepEqual(checkBudget(m, roomy), [], "exactly at the limit is allowed");
  const tight = { ...roomy, startupJsGzip: m.startupJs.gzip - 1 };
  const out = checkBudget(m, tight);
  assert.equal(out.length, 1);
  assert.match(out[0]!, /startup JS: \d+ B gzip is over the budget of \d+ B/);
});

test("the committed budget has a limit for each measured group", () => {
  const b = JSON.parse(readFileSync("apps/mini-app/size-budget.json", "utf8"));
  for (const k of ["startupJsGzip", "startupCssGzip", "largestLazyChunkGzip"]) assert.ok(Number.isInteger(b[k]) && b[k] > 1000, k);
});
