// Measures what the Mini App makes a phone download before it can show anything (ADR-0022): the entry
// script and the chunks and stylesheets that index.html loads up front, raw and gzipped. Shared by
// scripts/measure-webapp.mjs (CI, after the build) and test/webapp-size.test.ts.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";

const size = (file) => {
  const buf = readFileSync(file);
  return { raw: buf.length, gzip: gzipSync(buf).length };
};

/** Files index.html pulls in before first render: the module script, modulepreloads, stylesheets. */
export function startupFiles(html) {
  const refs = (re) => [...html.matchAll(re)].map((m) => m[1]).filter((p) => p.includes("/assets/"));
  const strip = (p) => p.slice(p.indexOf("assets/"));
  const js = new Set([
    ...refs(/<script[^>]*type="module"[^>]*src="([^"]+)"/g),
    ...refs(/<link[^>]*rel="modulepreload"[^>]*href="([^"]+)"/g),
  ]);
  const css = new Set(refs(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g));
  return { js: [...js].map(strip), css: [...css].map(strip) };
}

const sum = (dir, files) => {
  let raw = 0;
  let gzip = 0;
  for (const f of files) {
    const s = size(join(dir, f));
    raw += s.raw;
    gzip += s.gzip;
  }
  return { raw, gzip, files };
};

/** Sizes of the startup JS, startup CSS and the biggest lazily loaded JS chunk in a built app. */
export function measureWebapp(dir) {
  const html = readFileSync(join(dir, "index.html"), "utf8");
  const { js, css } = startupFiles(html);
  const startup = new Set(js);
  let largest = { file: "", raw: 0, gzip: 0 };
  for (const f of readdirSync(join(dir, "assets"))) {
    if (!f.endsWith(".js") || startup.has(`assets/${f}`) || !statSync(join(dir, "assets", f)).isFile()) continue;
    const s = size(join(dir, "assets", f));
    if (s.gzip > largest.gzip) largest = { file: f, ...s };
  }
  return { startupJs: sum(dir, js), startupCss: sum(dir, css), largestLazyChunk: largest };
}

/** Violations of the budget (gzip bytes), as readable lines; empty when everything fits. */
export function checkBudget(sizes, budget) {
  const out = [];
  const limit = (name, actual, max) => {
    if (actual > max) out.push(`${name}: ${actual} B gzip is over the budget of ${max} B`);
  };
  limit("startup JS", sizes.startupJs.gzip, budget.startupJsGzip);
  limit("startup CSS", sizes.startupCss.gzip, budget.startupCssGzip);
  limit(`largest lazy chunk (${sizes.largestLazyChunk.file})`, sizes.largestLazyChunk.gzip, budget.largestLazyChunkGzip);
  return out;
}
