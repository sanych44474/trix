import { test } from "node:test";
import assert from "node:assert/strict";
import { assemblePayload, isoDaysBefore, isoWeekdayOf } from "../src/domain/dashboardPayload";
import { maintenanceCalories, restDayTargetsFor } from "../src/domain/mealplan";
import type { BodyLogDoc, NutritionLogDoc, StrengthRecordDoc, UserDoc, WorkoutLogDoc } from "../src/types";

// 2026-07-01 is a Wednesday (ISO weekday 3).
const TODAY = "2026-07-01";

const user = (over: Partial<UserDoc["profile"]> = {}): UserDoc =>
  ({
    _id: 1,
    chatId: 1,
    lang: "en",
    onboarded: true,
    role: "solo",
    profile: { trainingWeekdays: [1, 3], timezone: "UTC", ...over },
    nutrition: { calories: 2200, protein: 160, fats: 70, carbs: 230 },
    session: { mode: "idle" },
    createdAt: new Date(0),
    updatedAt: new Date(0),
  }) as UserDoc;

const wlog = (date: string, completed = true, name = "Bench Press", sets = 4): WorkoutLogDoc => ({
  userId: 1,
  date,
  weekday: isoWeekdayOf(date),
  completed,
  createdAt: new Date(0),
  exercises: [{ name, skipped: false, setsDone: Array.from({ length: sets }, () => ({ reps: 8, weight: 60 })) }],
});

const nlog = (date: string, kcal: number, protein: number): NutritionLogDoc => ({
  userId: 1,
  date,
  meals: [
    { desc: "a", kcal: kcal / 2, protein: protein / 2, fats: 10, carbs: 30 },
    { desc: "b", kcal: kcal / 2, protein: protein / 2, fats: 10, carbs: 30 },
  ],
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

const strength = (exercise: string, hist: [string, number, number][]): StrengthRecordDoc => ({
  userId: 1,
  exercise,
  bestWeight: Math.max(...hist.map((h) => h[1])),
  bestReps: 5,
  bestSeconds: 0,
  bestMeters: 0,
  metric: "reps",
  history: hist.map(([date, weight, reps]) => ({ date, weight, reps })),
  updatedAt: new Date(0),
});

const body = (date: string, weight: number): BodyLogDoc => ({ userId: 1, date, weight, createdAt: new Date(0) });

const empty = { bodyLogs: [], workouts: [], records: [], nutrition: [], plan: null, checkin: null };

test("isoDaysBefore / isoWeekdayOf: date math", () => {
  assert.equal(isoDaysBefore(TODAY, 1), "2026-06-30");
  assert.equal(isoDaysBefore(TODAY, 31), "2026-05-31");
  assert.equal(isoWeekdayOf(TODAY), 3); // Wed
  assert.equal(isoWeekdayOf("2026-06-28"), 7); // Sun
});

test("calendar: done / missed / rest classification", () => {
  const p = assemblePayload(user(), TODAY, { ...empty, workouts: [wlog("2026-06-29")] });
  const byDate = new Map(p.calendar.days.map((d) => [d.date, d.s]));
  assert.equal(p.calendar.days.length, 84);
  assert.equal(byDate.get("2026-06-29"), "done"); // Mon, logged
  assert.equal(byDate.get("2026-06-24"), "missed"); // past Wed, planned, no log
  assert.equal(byDate.get("2026-06-28"), "rest"); // Sun, not planned
  assert.equal(byDate.get(TODAY), "rest"); // today never counts as missed
});

test("volume: only the last 7 days feed the weekly sets", () => {
  const p = assemblePayload(user(), TODAY, {
    ...empty,
    workouts: [wlog("2026-06-29", true, "Bench Press", 4), wlog("2026-06-10", true, "Bench Press", 9)],
  });
  const chest = p.volume.find((v) => v.group === "chest")!;
  assert.equal(chest.sets, 4);
});

test("exercises: reps-metric only, e1RM computed, needs 2+ points", () => {
  const p = assemblePayload(user(), TODAY, {
    ...empty,
    records: [
      strength("Squat", [["2026-06-01", 100, 5], ["2026-06-15", 105, 5]]),
      strength("One-shot", [["2026-06-01", 50, 5]]), // 1 point → dropped
    ],
  });
  assert.equal(p.exercises.length, 1);
  assert.equal(p.exercises[0].name, "Squat");
  assert.equal(p.exercises[0].points[0].e1rm, 116.7); // 100*(1+5/30)
});

test("macros: 7 day sums with training flags and targets passthrough", () => {
  const p = assemblePayload(user(), TODAY, { ...empty, nutrition: [nlog("2026-06-30", 1800, 120)] });
  assert.equal(p.macros.days.length, 7);
  const tue = p.macros.days.find((d) => d.date === "2026-06-30")!;
  assert.equal(tue.kcal, 1800);
  assert.equal(tue.p, 120);
  assert.equal(tue.training, false); // Tue not in [Mon, Wed]
  assert.equal(p.macros.days.find((d) => d.date === TODAY)!.training, true); // Wed
  assert.equal(p.macros.targets?.calories, 2200);
});

// Targets saved before the under-16 rule (or by any older path) are shown at maintenance at least,
// and the rest day follows the shown day (ADR-0019).
test("macros: stored targets below maintenance are shown at maintenance under 16", () => {
  const plan = { split: [], restDayNutrition: { calories: 1500, protein: 160, fats: 70, carbs: 100 } } as never;
  const low = { ...user({ age: 14, weightKg: 60, heightCm: 168, sex: "male" }), nutrition: { calories: 1700, protein: 160, fats: 70, carbs: 120 } };
  const p = assemblePayload(low, TODAY, { ...empty, plan });
  const m = maintenanceCalories(low.profile);
  assert.ok(m > 1700);
  assert.equal(p.macros.targets?.calories, m);
  assert.deepEqual(p.macros.restTargets, restDayTargetsFor(low.profile, p.macros.targets!));
  assert.ok(p.macros.restTargets!.calories >= m, "the rest day is not below maintenance either");
  const adult = assemblePayload({ ...low, profile: { ...low.profile, age: 30 } }, TODAY, { ...empty, plan });
  assert.equal(adult.macros.targets?.calories, 1700);
  assert.equal(adult.macros.restTargets?.calories, 1500);
});

test("weight: points + goal projection passthrough", () => {
  const p = assemblePayload(user({ goalWeight: 78 }), TODAY, {
    ...empty,
    bodyLogs: [body("2026-06-01", 84), body("2026-06-15", 83), body("2026-06-29", 82)],
  });
  assert.equal(p.weight.points.length, 3);
  assert.equal(p.weight.goal, 78);
  assert.ok(p.weight.projection);
  assert.ok(p.weight.projection!.onTrack);
  assert.ok(p.weight.projection!.slopePerWeek < 0);
});

test("recovery: no signals at all -> a clean score, wired through from assemblePayload", () => {
  const p = assemblePayload(user(), TODAY, { ...empty });
  assert.equal(p.recovery.score, 100);
  assert.equal(p.recovery.label, "great");
  assert.deepEqual(p.recovery.factors, []);
});

test("recovery: a poor check-in lowers the score and names the factor", () => {
  const p = assemblePayload(user(), TODAY, {
    ...empty,
    checkin: { userId: 1, date: TODAY, energy: 1, sleep: 3, stress: 2, createdAt: new Date() },
  });
  assert.ok(p.recovery.score < 100);
  assert.deepEqual(p.recovery.factors[0], { code: "low_energy" });
});

test("calendar: no misses before the person started (sign-up, or an earlier logged workout)", () => {
  const fresh = { ...user(), createdAt: new Date(`${isoDaysBefore(TODAY, 3)}T09:00:00Z`) } as UserDoc;
  const p = assemblePayload(fresh, TODAY, empty);
  const missed = p.calendar.days.filter((d) => d.s === "missed").map((d) => d.date);
  assert.ok(missed.every((d) => d >= isoDaysBefore(TODAY, 3)), `missed before sign-up: ${missed}`);
  assert.ok(missed.includes("2026-06-29"), "a planned Monday after sign-up is still missed");
  // A back-filled workout three weeks before sign-up moves the start back to it.
  const early = isoDaysBefore(TODAY, 21);
  const q = assemblePayload(fresh, TODAY, { ...empty, workouts: [wlog(early)] });
  const qMissed = q.calendar.days.filter((d) => d.s === "missed").map((d) => d.date);
  assert.ok(qMissed.length > 0 && qMissed.every((d) => d >= early));
});
