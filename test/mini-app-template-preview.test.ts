import { test } from "node:test";
import assert from "node:assert/strict";
import { exerciseMeta, previewTotals, TEMPLATE_EVENTS } from "../apps/mini-app/src/logic/templatePreview";

const days = [
  { weekday: 1, name: "Mon", muscleGroup: "Push", exercises: [{ index: 0, name: "Bench", sets: "3x8-10", startWeight: "60 kg", metric: "kg" }, { index: 1, name: "OHP", sets: "3x8", startWeight: "—", metric: "kg" }] },
  { weekday: 4, name: "Thu", muscleGroup: "Legs", exercises: [{ index: 0, name: "Squat", sets: "4x6", startWeight: "", metric: "kg" }] },
];

test("template preview totals count training days and exercises", () => {
  assert.deepEqual(previewTotals(days), { days: 2, exercises: 3 });
  assert.deepEqual(previewTotals([]), { days: 0, exercises: 0 });
});

test("an exercise line shows sets×reps and the start weight only when there is one", () => {
  assert.equal(exerciseMeta(days[0].exercises[0]), "3×8-10 · 60 kg");
  assert.equal(exerciseMeta(days[0].exercises[1]), "3×8");
  assert.equal(exerciseMeta(days[1].exercises[0]), "4×6");
  // A sets field that is not "NxM" is shown as written.
  assert.equal(exerciseMeta({ sets: "AMRAP 10 min", startWeight: "" }), "AMRAP 10 min");
});

test("the funnel events pass the server's app_* allowlist", () => {
  for (const name of Object.values(TEMPLATE_EVENTS)) assert.match(name, /^app_[a-z0-9_]{2,40}$/);
});
