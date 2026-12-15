import { test } from "node:test";
import assert from "node:assert/strict";
import { formatLastSet, lastSetHints, type LastSetUnits } from "../apps/mini-app/src/logic/lastSet";
import { prefillFromLast, type LoggerExercise } from "../apps/mini-app/src/logic/logger";

const units: LastSetUnits = { kg: "kg", sec: "s", m: "m", bw: "BW" };
const ex = (over: Partial<LoggerExercise>): LoggerExercise => ({ index: 0, name: "Bench press", metric: "reps", sets: 3, ...over }) as LoggerExercise;
const set = (w: number, r: number, sec = 0, m = 0) => ({ w, r, sec, m });

test("formatLastSet: weight × reps, bodyweight, decimals by language", () => {
  assert.equal(formatLastSet(set(60, 8), "reps", units, "en"), "60 kg × 8");
  assert.equal(formatLastSet(set(62.5, 6), "reps", units, "en"), "62.5 kg × 6");
  assert.equal(formatLastSet(set(62.5, 6), "reps", units, "uk"), "62,5 kg × 6");
  assert.equal(formatLastSet(set(0, 12), "reps", units, "en"), "BW × 12");
});

test("formatLastSet: timed and distance sets show seconds and meters", () => {
  assert.equal(formatLastSet(set(0, 0, 45), "time", units, "en"), "45 s");
  assert.equal(formatLastSet(set(10, 0, 60), "time", units, "en"), "10 kg · 60 s");
  assert.equal(formatLastSet(set(0, 0, 0, 400), "distance", units, "en"), "400 m");
  assert.equal(formatLastSet(set(0, 0, 0, 1.5), "distance", units, "uk"), "1,5 m");
});

test("formatLastSet: nothing logged in the measured field gives no hint", () => {
  assert.equal(formatLastSet(set(60, 0), "reps", units, "en"), null);
  assert.equal(formatLastSet(set(0, 10, 0), "time", units, "en"), null);
  assert.equal(formatLastSet(set(0, 0, 0, 0), "distance", units, "en"), null);
});

test("lastSetHints: shown from the payload without tapping Repeat last (no prefill)", () => {
  const exercise = ex({ last: [set(60, 8), set(60, 7), set(57.5, 8)] });
  assert.equal(exercise.prefill, undefined);
  assert.deepEqual(lastSetHints(exercise, 3, units, "en"), ["60 kg × 8", "60 kg × 7", "57.5 kg × 8"]);
});

test("lastSetHints: Repeat last does not change the hints", () => {
  const exercise = ex({ last: [set(60, 8), set(60, 7)] });
  const repeated = prefillFromLast(exercise);
  assert.deepEqual(lastSetHints(repeated, 2, units, "en"), lastSetHints(exercise, 2, units, "en"));
});

test("lastSetHints: no history gives no hints", () => {
  assert.deepEqual(lastSetHints(ex({}), 3, units, "en"), [null, null, null]);
  assert.deepEqual(lastSetHints(ex({ last: [] }), 2, units, "en"), [null, null]);
});

test("lastSetHints: more rows today than last time leaves the extra rows without a hint", () => {
  assert.deepEqual(lastSetHints(ex({ last: [set(60, 8)] }), 3, units, "en"), ["60 kg × 8", null, null]);
});

test("lastSetHints: fewer rows today shows only the rows that exist", () => {
  assert.deepEqual(lastSetHints(ex({ last: [set(60, 8), set(60, 8), set(60, 6), set(60, 5)] }), 2, units, "en"), ["60 kg × 8", "60 kg × 8"]);
});

test("lastSetHints: timed exercise", () => {
  assert.deepEqual(lastSetHints(ex({ metric: "time", last: [set(0, 0, 45), set(0, 0, 40)] }), 2, units, "en"), ["45 s", "40 s"]);
});
