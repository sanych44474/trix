// The chart axis scale (src/domain/chartScale.ts, ADR-0021): round ticks that cover the data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chartScale, scaleFraction } from "../src/domain/chartScale";

const isNice = (step: number) => {
  const f = step / 10 ** Math.floor(Math.log10(step));
  return [1, 2, 2.5, 5].some((n) => Math.abs(f - n) < 1e-9);
};

test("a body-weight range gets round kilogram ticks that cover every value", () => {
  const s = chartScale(81.3, 84.7);
  // 81..85 would need five labels; four fit on a 2 kg step.
  assert.deepEqual(s.ticks, [80, 82, 84, 86]);
});

test("ticks are evenly spaced on a 1/2/2.5/5 step and never exceed the cap", () => {
  for (const [lo, hi, n] of [[0, 17.5, 4], [3, 7, 3], [120, 162.5, 5], [0.12, 0.47, 4], [-3, 9, 4], [0, 1e6, 6]] as const) {
    const s = chartScale(lo, hi, n);
    assert.ok(s.ticks.length >= 2 && s.ticks.length <= n, `${lo}..${hi}: ${s.ticks}`);
    assert.ok(isNice(s.step), `${lo}..${hi}: step ${s.step}`);
    assert.ok(s.min <= lo && s.max >= hi, `${lo}..${hi} covered by ${s.min}..${s.max}`);
    for (let i = 1; i < s.ticks.length; i++) assert.ok(Math.abs(s.ticks[i]! - s.ticks[i - 1]! - s.step) < 1e-9);
  }
});

test("float noise is rounded off the labels", () => {
  const s = chartScale(0.1, 0.7, 4);
  for (const t of s.ticks) assert.equal(String(t).length <= 4, true, `tick ${t}`);
});

test("a flat series, swapped ends and junk input still give a usable axis", () => {
  const flat = chartScale(80, 80);
  assert.ok(flat.min < 80 && flat.max > 80);
  assert.deepEqual(chartScale(0, 0).ticks.length >= 2, true);
  assert.deepEqual(chartScale(10, 2), chartScale(2, 10));
  assert.deepEqual(chartScale(Number.NaN, 5), { min: 0, max: 1, ticks: [0, 1], step: 1 });
});

test("scaleFraction places values between the ends", () => {
  const s = chartScale(0, 10, 3);
  assert.equal(scaleFraction(s, s.min), 0);
  assert.equal(scaleFraction(s, s.max), 1);
  assert.equal(scaleFraction(s, (s.min + s.max) / 2), 0.5);
});
