// node scripts/measure-webapp.mjs [--check]
// Prints the Mini App's startup download (run `npm run build:webapp:v2` first). With --check, exits 1 when
// it is over apps/mini-app/size-budget.json, which is how CI keeps the app from quietly growing (ADR-0022).
import { readFileSync } from "node:fs";
import { measureWebapp, checkBudget } from "./webappSize.mjs";

const dir = new URL("../public/app-v2", import.meta.url).pathname;
const budget = JSON.parse(readFileSync(new URL("../apps/mini-app/size-budget.json", import.meta.url), "utf8"));
const s = measureWebapp(dir);
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
console.log(`startup JS   ${kb(s.startupJs.raw)} raw, ${kb(s.startupJs.gzip)} gzip (${s.startupJs.files.length} files)`);
console.log(`startup CSS  ${kb(s.startupCss.raw)} raw, ${kb(s.startupCss.gzip)} gzip`);
console.log(`largest lazy ${s.largestLazyChunk.file}: ${kb(s.largestLazyChunk.raw)} raw, ${kb(s.largestLazyChunk.gzip)} gzip`);
if (process.argv.includes("--check")) {
  const bad = checkBudget(s, budget);
  for (const line of bad) console.error(`BUDGET: ${line}`);
  if (bad.length) process.exit(1);
  console.log("within the size budget");
}
