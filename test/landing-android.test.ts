// The landing page offers the free APK from the GitHub Release the Android workflow publishes
// (.github/workflows/android-release.yml), in both languages, next to the Telegram button.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("docs/index.html", "utf8");

test("the landing links the latest APK release under the stable asset name, in both languages", () => {
  const link = html.match(/<a class="btn-2" href="([^"]*trix\.apk)"[^>]*>([\s\S]*?)<\/a>/);
  assert.ok(link, "an APK download button exists");
  assert.equal(link![1], "https://github.com/sanych44474/trix/releases/latest/download/trix.apk");
  assert.match(link![2], /data-uk="[^"]+"/);
  assert.match(link![2], /data-en="[^"]+"/);
});

test("the landing tells people how to install a file from outside a store", () => {
  assert.match(html, /data-uk="Android: відкрий завантажений файл/);
  assert.match(html, /data-en="Android: open the downloaded file/);
});

test("the workflow publishes the same asset name the landing links", () => {
  const wf = readFileSync(".github/workflows/android-release.yml", "utf8");
  assert.match(wf, /trix\.apk/);
});
