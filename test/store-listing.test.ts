// The store listing (store/listing.md): both languages present and inside the strictest common
// store limits, and the icon is a 512x512 PNG, so one set of texts fits every free channel.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const md = readFileSync("store/listing.md", "utf8");
const section = (heading: string) => {
  const start = md.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `section ${heading}`);
  const next = md.indexOf("\n## ", start + 4);
  return md.slice(start, next < 0 ? undefined : next);
};
const field = (s: string, label: string) => {
  const m = s.match(new RegExp(`\\*\\*${label}:\\*\\*\\s*(.+)`));
  assert.ok(m, `field ${label}`);
  return m![1]!.trim();
};

for (const [heading, title, short] of [["English", "Title", "Short description"], ["Українська", "Назва", "Короткий опис"]] as const) {
  test(`${heading}: title ≤ 30, short description ≤ 80, full description ≤ 4000 characters`, () => {
    const s = section(heading);
    assert.ok(field(s, title).length <= 30, `title: ${field(s, title).length}`);
    assert.ok(field(s, short).length <= 80, `short: ${field(s, short).length}`);
    const body = s.slice(s.search(/\*\*(Full description|Повний опис):\*\*/)).length;
    assert.ok(body > 300 && body <= 4000, `full description: ${body}`);
  });
}

test("the full descriptions mention the trainer's voice and workout logging in both languages", () => {
  assert.match(section("English"), /log a workout for them and edit the plan by voice/);
  assert.match(section("Українська"), /записують тренування за них і правлять план голосом/);
});

test("the icon is a 512x512 PNG without an alpha channel", () => {
  const png = readFileSync("store/icon-512.png");
  assert.equal(png.subarray(1, 4).toString("latin1"), "PNG");
  assert.equal(png.readUInt32BE(16), 512);
  assert.equal(png.readUInt32BE(20), 512);
  assert.equal(png[25], 2, "colour type 2 (RGB), no alpha");
});

test("the links in the listing point at the stable APK name the workflow publishes", () => {
  assert.match(md, /releases\/latest\/download\/trix\.apk/);
});
