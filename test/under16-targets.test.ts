// The under-16 rule on the paths that read stored targets (ADR-0019): the Fuel screen
// (GET /api/v2/nutrition) and the recipe action measure against clamped targets, a rest day never
// drops below maintenance, and an age edit across 16 re-derives the stored targets. Through
// handleV2Api, the path production takes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleV2Api } from "../src/webapp/v2Api";
import { getOrCreateUser, getUser, updateUser } from "../src/adapters/d1/v2Users";
import { getActivePlan, setActivePlan } from "../src/adapters/d1/v2Plans";
import { localParts } from "../src/domain/localTime";
import { adaptPlan } from "../src/domain/planAdapt";
import { computeTargets, maintenanceCalories, planNutrition, restDayTargets, restDayTargetsFor, shownTargets } from "../src/domain/mealplan";
import { newDb } from "./harness";
import type { BankPlan, Env, NutritionTargets, PlanDoc, UserDoc, UserProfile } from "../src/types";

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const teen = { weightKg: 60, heightCm: 168, age: 14, sex: "male", goal: "fat loss", timezone: "UTC" } as UserProfile;
const cut: NutritionTargets = { calories: 1700, protein: 140, fats: 60, carbs: 150 };
const cutRest: NutritionTargets = { calories: 1500, protein: 140, fats: 60, carbs: 100 };

test("restDayTargetsFor: under 16 a rest day is never below maintenance; adults keep the usual rest day", () => {
  const day = computeTargets(teen);
  assert.ok(restDayTargetsFor(teen, day).calories >= maintenanceCalories(teen));
  const adult = { ...teen, age: 30 };
  assert.deepEqual(restDayTargetsFor(adult, computeTargets(adult)), restDayTargets(computeTargets(adult)));
});

test("every builder's rest day respects maintenance under 16 (bank plan, AI plan with and without metrics)", () => {
  const m = maintenanceCalories(teen);
  const bank = { split: [], nutrition: cut, supplements: [], methodology: "" } as unknown as BankPlan;
  assert.ok(adaptPlan(bank, teen, 1).restDayNutrition!.calories >= m);
  assert.ok(planNutrition(teen, cut, cutRest).restDayNutrition!.calories >= m);
  const noMetrics = { age: 14, sex: "male" } as UserProfile;
  assert.ok(planNutrition(noMetrics, cut, cutRest).restDayNutrition!.calories >= maintenanceCalories(noMetrics));
});

test("shownTargets: stored training and rest targets are raised to maintenance under 16, untouched otherwise", () => {
  const m = maintenanceCalories(teen);
  const s = shownTargets(teen, cut, cutRest);
  assert.equal(s.targets?.calories, m);
  assert.ok(s.restTargets!.calories >= m);
  const high = { calories: 3500, protein: 140, fats: 90, carbs: 500 };
  const highRest = { calories: 3100, protein: 140, fats: 90, carbs: 400 };
  assert.ok(shownTargets(teen, high, highRest).restTargets!.calories >= m, "a stored rest day of a surplus is clamped too");
  assert.deepEqual(shownTargets({ ...teen, age: 30 }, cut, cutRest), { targets: cut, restTargets: cutRest });
});

async function setup(id: number, profile: UserProfile, restToday: boolean) {
  const db = newDb();
  await getOrCreateUser(db, id, id, "en", "Kid");
  const u = (await getUser(db, id)) as UserDoc;
  await updateUser(db, id, { onboarded: true, nutrition: cut, profile: { ...u.profile, ...profile } } as Parameters<typeof updateUser>[2]);
  const { weekday } = localParts("UTC");
  const planDay = restToday ? (weekday % 7) + 1 : weekday;
  await setActivePlan(db, {
    userId: id, active: true, status: "active",
    split: [{ weekday: planDay, muscleGroup: "Push", exercises: [{ name: "Bench Press", sets: "3 × 8", startWeight: "40 kg", technique: "" }] }],
    nutrition: cut, restDayNutrition: cutRest, supplements: [], methodology: "",
    generatedAt: new Date("2026-01-01T00:00:00.000Z"), schemaVersion: 1,
  } as unknown as PlanDoc);
  const env = { DB: db, ALLOW_DEBUG_USER: "1", TELEGRAM_BOT_TOKEN: "t" } as unknown as Env;
  const call = async (method: string, path: string, body?: unknown) => {
    const request = new Request(`https://x.test${path}?debugUser=${id}`, {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}),
    });
    const res = await handleV2Api(request, new URL(request.url), env, ctx);
    return { status: res.status, body: (await res.json()) as { data: Record<string, unknown> } };
  };
  return { db, call };
}

test("GET /api/v2/nutrition: an under-16 with a stored cut sees maintenance on a training day and on a rest day", async () => {
  const m = maintenanceCalories(teen);
  const training = await setup(41, teen, false);
  const t = await training.call("GET", "/api/v2/nutrition");
  assert.equal(t.status, 200, JSON.stringify(t.body));
  assert.equal((t.body.data.targets as NutritionTargets).calories, m);
  const rest = await setup(42, teen, true);
  const r = await rest.call("GET", "/api/v2/nutrition");
  assert.equal(r.body.data.isRestDay, true);
  assert.ok((r.body.data.targets as NutritionTargets).calories >= m);
  const adult = await setup(43, { ...teen, age: 30 }, true);
  assert.equal(((await adult.call("GET", "/api/v2/nutrition")).body.data.targets as NutritionTargets).calories, cutRest.calories);
});

test("POST /api/v2/profile: an age edit across 16 re-derives the stored targets; other edits keep them", async () => {
  const s = await setup(44, { ...teen, age: 17 }, false);
  const same = await s.call("POST", "/api/v2/profile", { name: "Kid" });
  assert.equal(same.status, 200, JSON.stringify(same.body));
  assert.equal(((await getUser(s.db, 44)) as UserDoc).nutrition?.calories, cut.calories, "no age change: adaptive corrections stay");
  const down = await s.call("POST", "/api/v2/profile", { age: 15 });
  assert.equal(down.status, 200, JSON.stringify(down.body));
  const u = (await getUser(s.db, 44)) as UserDoc;
  assert.equal(u.profile.age, 15);
  assert.ok(u.nutrition!.calories >= maintenanceCalories(u.profile), `stored ${u.nutrition?.calories}`);
  const plan = await getActivePlan(s.db, 44);
  assert.ok(plan!.restDayNutrition!.calories >= maintenanceCalories(u.profile), "the plan's rest day too");
  await s.call("POST", "/api/v2/profile", { age: 16 });
  const back = (await getUser(s.db, 44)) as UserDoc;
  assert.equal(back.nutrition?.calories, computeTargets(back.profile).calories, "turning 16: the goal's targets again");
});
