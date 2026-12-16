// The under-16 rule (docs/adr/0019-policy-acceptance-and-under-16-rule.md): no calorie-deficit
// targets below 16, and an unknown age is no restriction. One pure function (noDeficitUnder16) is
// the clamp; computeTargets runs it on both of its paths, so every caller (AI plan, bank plan,
// profile recompute, the nutrition screen) gets it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isUnder16 } from "../src/domain/ageRules";
import { planUser } from "../src/ai/planPrompts";
import { recoverySystem } from "../src/ai/prompts";
import { computeTargets, maintenanceCalories, noDeficitUnder16, planNutrition, restDayTargets, restDayTargetsFor } from "../src/domain/mealplan";
import type { UserProfile } from "../src/types";

const teen = { weightKg: 55, heightCm: 165, age: 14, sex: "female", daysPerWeek: 3, goal: "fat loss" } as UserProfile;

test("isUnder16: 15 is under, 16 is not, unknown or nonsense is no restriction", () => {
  assert.equal(isUnder16(15), true);
  assert.equal(isUnder16(10), true);
  assert.equal(isUnder16(16), false);
  assert.equal(isUnder16(40), false);
  assert.equal(isUnder16(undefined), false);
  assert.equal(isUnder16(0), false, "0 is a missing answer, not a newborn");
  assert.equal(isUnder16(Number.NaN), false);
});

test("computeTargets: a fat-loss goal under 16 gets maintenance, not the 20% deficit", () => {
  const t = computeTargets(teen);
  assert.equal(t.calories, maintenanceCalories(teen));
  const adult = computeTargets({ ...teen, age: 16 });
  assert.ok(adult.calories < t.calories, "at 16 the deficit applies as before");
  const unknown = computeTargets({ ...teen, age: undefined });
  assert.ok(unknown.calories < maintenanceCalories({ ...teen, age: undefined }), "unknown age: no restriction");
});

test("computeTargets: a gain goal under 16 keeps its surplus (only a deficit is removed)", () => {
  const t = computeTargets({ ...teen, goal: "muscle gain" });
  assert.ok(t.calories > maintenanceCalories(teen));
});

test("computeTargets: plan macros below maintenance are raised for under 16, left alone otherwise", () => {
  const low = { calories: 1500, protein: 110, fats: 50, carbs: 150 };
  const t = computeTargets(teen, low);
  const m = maintenanceCalories(teen);
  assert.equal(t.calories, m);
  assert.equal(t.protein, 110, "protein and fat are kept");
  assert.equal(t.fats, 50);
  assert.equal(t.carbs, 150 + Math.round((m - 1500) / 4), "the added energy goes to carbs");
  assert.deepEqual(computeTargets({ ...teen, age: 30 }, low), low);
});

test("noDeficitUnder16: returns the same object when nothing changes", () => {
  const high = { calories: 4000, protein: 120, fats: 80, carbs: 600 };
  assert.equal(noDeficitUnder16(teen, high), high);
  const low = { calories: 1200, protein: 100, fats: 40, carbs: 100 };
  assert.equal(noDeficitUnder16({ ...teen, age: 25 }, low), low);
  assert.notEqual(noDeficitUnder16(teen, low), low);
});

test("restDayTargets of a clamped day stay derived from it", () => {
  const t = computeTargets(teen);
  const rest = restDayTargets(t);
  assert.ok(rest.calories < t.calories && rest.protein === t.protein);
});

// The AI plan path (features/plan/planBuild.ts): with body metrics the formula pins the numbers; without
// them the model's numbers are kept, but never below maintenance under 16.
test("planNutrition: the AI's numbers are clamped under 16 when no formula can pin them", () => {
  const noMetrics = { age: 14, sex: "male", goal: "fat loss" } as UserProfile;
  const ai = { calories: 1600, protein: 120, fats: 55, carbs: 150, notes: "n" };
  const aiRest = { calories: 1400, protein: 120, fats: 55, carbs: 100 };
  const r = planNutrition(noMetrics, ai, aiRest);
  assert.equal(r.nutrition.calories, maintenanceCalories(noMetrics));
  assert.equal(r.nutrition.notes, "n");
  assert.deepEqual(r.restDayNutrition, restDayTargetsFor(noMetrics, r.nutrition), "rest day follows the clamped day, not below maintenance");
  const adult = planNutrition({ ...noMetrics, age: 30 }, ai, aiRest);
  assert.deepEqual(adult, { nutrition: ai, restDayNutrition: aiRest }, "adults: unchanged");
  const pinned = planNutrition(teen, ai, aiRest);
  assert.equal(pinned.nutrition.calories, computeTargets(teen).calories);
  assert.deepEqual(pinned.restDayNutrition, restDayTargetsFor(teen, computeTargets(teen)));
});

test("planUser: the plan model is told an under-16 client gets maintenance and no deficit", () => {
  assert.match(planUser(teen), /UNDER 16/);
  assert.doesNotMatch(planUser({ ...teen, age: 16 }), /UNDER 16/);
  assert.doesNotMatch(planUser({ ...teen, age: undefined }), /UNDER 16/);
});

test("recoverySystem: the over-target tips never suggest a deficit under 16", () => {
  const adult = recoverySystem("en", 2600, 2200, false);
  assert.match(adult, /deficit/);
  const kid = recoverySystem("uk", 2600, 2200, true);
  assert.match(kid, /UNDER 16/);
  assert.match(kid, /Ukrainian/);
  assert.doesNotMatch(kid, /not crash/, "the deficit example is gone");
  assert.match(kid, /400 over/);
});
