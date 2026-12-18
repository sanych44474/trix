// The logger's set inputs and buttons (ADR-0021): flat fields on the card with a hairline edge, a lime ring
// when a field is focused and a lime fill when a set is done. They read only theme tokens, so the dark
// default, light and high contrast all draw them correctly; the earlier neumorphic shadows are gone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Whitespace collapsed, so the checks survive the formatter putting each declaration on its own line.
const css = readFileSync("apps/mini-app/src/styles.css", "utf8").replace(/\s+/g, " ");
const focus = readFileSync("apps/mini-app/src/train/FocusExercise.tsx", "utf8");

test("set fields are flat on theme tokens: a hairline edge, a lime focus ring, a lime done state", () => {
  assert.doesNotMatch(css, /--soft-(lo|hi)/, "no neumorphic shadow tokens are left");
  assert.match(css, /\.set-field \{[^}]*background: var\(--surface-2\)[^}]*box-shadow: inset 0 0 0 1px var\(--line\)/);
  assert.match(css, /\.set-field:focus-within \{[^}]*var\(--accent\)/);
  assert.match(css, /\.set-ok\.on \{[^}]*background: var\(--accent\); color: var\(--on-accent\)/);
  assert.match(css, /\.soft-x \{[^}]*width: 44px; height: 44px/, "the remove button is a full tap target");
});

test("removing a set is a ✕ button that still says what it does to a screen reader", () => {
  assert.match(focus, /className="soft-x" aria-label=\{t\(lang, "set_remove_btn"\)\}/);
});
