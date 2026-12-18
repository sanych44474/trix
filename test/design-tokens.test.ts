// The design tokens both apps are drawn with (src/domain/designTokens.ts, ADR-0019): the generated CSS
// and Kotlin match the source, and every text colour is readable on the grounds it is used on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "../src/domain/designTokens";
import { PATHS, renderCss, renderKotlin } from "../scripts/gen-design-tokens.mjs";

test("the generated tokens.css and TokensGenerated.kt are up to date (run npm run gen:design-tokens)", () => {
  assert.equal(readFileSync(PATHS.css, "utf8"), renderCss(T), "apps/mini-app/src/tokens.css is stale");
  assert.equal(readFileSync(PATHS.kotlin, "utf8"), renderKotlin(T), "TokensGenerated.kt is stale");
});

const grounds = (p: T.Palette) => [p.bg, p.surface, p.surface2];

test("text, muted text and status text pass WCAG AA (4.5:1) on every ground, in every palette", () => {
  for (const [name, p] of Object.entries({ DARK: T.DARK, LIGHT: T.LIGHT, CONTRAST: T.CONTRAST })) {
    for (const g of grounds(p)) {
      for (const key of ["text", "muted", "accentInk", "goodInk", "warnInk", "badInk"] as const) {
        const r = T.contrastRatio(p[key], g);
        assert.ok(r >= 4.5, `${name}.${key} ${p[key]} on ${g}: ${r.toFixed(2)}`);
      }
      assert.ok(T.contrastRatio(p.iconMuted, g) >= 3, `${name}.iconMuted on ${g}`);
    }
    assert.ok(T.contrastRatio(p.onAccent, p.accent) >= 4.5, `${name}: text on the accent`);
    assert.ok(T.contrastRatio(p.onGood, p.good) >= 4.5, `${name}: text on good`);
    assert.ok(T.contrastRatio(p.onAccentContainer, p.accentContainer) >= 4.5, `${name}: text on the accent container`);
  }
});

test("every alternative accent is readable too", () => {
  for (const [name, a] of Object.entries(T.ACCENTS)) {
    for (const g of grounds(T.DARK)) assert.ok(T.contrastRatio(a.dark.accentInk, g) >= 4.5, `${name} dark ink on ${g}`);
    for (const g of grounds(T.LIGHT)) assert.ok(T.contrastRatio(a.light.accentInk, g) >= 4.5, `${name} light ink on ${g}`);
    assert.ok(T.contrastRatio(a.dark.onAccent, a.dark.accent) >= 4.5, `${name} dark on-accent`);
    assert.ok(T.contrastRatio(a.light.onAccent, a.light.accent) >= 4.5, `${name} light on-accent`);
  }
});

test("contrast ratio: known values", () => {
  assert.equal(T.contrastRatio("#000000", "#FFFFFF").toFixed(1), "21.0");
  assert.equal(T.contrastRatio("#FFFFFF", "#FFFFFF"), 1);
});

test("the scales are increasing and the smallest text size is 11", () => {
  const inc = (o: Record<string, number>) => Object.values(o).every((v, i, a) => i === 0 || v > a[i - 1]);
  assert.ok(inc(T.SPACE) && inc(T.RADIUS) && inc(T.FONT));
  assert.equal(T.FONT.xs, 11);
});
