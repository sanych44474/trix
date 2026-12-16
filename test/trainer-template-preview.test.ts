// GET /api/v2/trainer/templates/:id: a trainer reads one saved template's content before assigning it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { newDb } from "./harness";
import { getOrCreateUser, updateUser } from "../src/adapters/d1/v2Users";
import { saveTrainerTemplate } from "../src/adapters/d1/v2TrainerPrograms";
import { handleV2Api } from "../src/webapp/v2Api";
import type { BankPlan, Env } from "../src/types";

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

function env(db: ReturnType<typeof newDb>): Env {
  return { DB: db, ALLOW_DEBUG_USER: "1", TELEGRAM_BOT_TOKEN: "t" } as unknown as Env;
}

async function get(db: ReturnType<typeof newDb>, userId: number, path: string) {
  const r = new Request(`https://example.test${path}?debugUser=${userId}`);
  return handleV2Api(r, new URL(r.url), env(db), ctx);
}

async function trainer(db: ReturnType<typeof newDb>, id: number) {
  await getOrCreateUser(db, id, id, "en", `Coach ${id}`);
  await updateUser(db, id, { role: "trainer" });
}

const plan = {
  split: [
    { weekday: 4, muscleGroup: "Legs", exercises: [{ name: "Back Squat", sets: "4x6-8", startWeight: "80 kg", note: "Pause at the bottom" }] },
    {
      weekday: 1,
      muscleGroup: "Push",
      exercises: [
        { name: "Bench Press", sets: "3x8-10", startWeight: "60 kg" },
        { name: "Overhead Press", sets: "3x8", startWeight: "35 kg" },
      ],
    },
  ],
  nutrition: { calories: 2000, protein: 150, fats: 60, carbs: 200 },
  supplements: [],
  methodology: "Double progression: add reps, then weight.",
} as unknown as BankPlan;

test("template preview: the owning trainer reads days, exercises and notes in the plan view shape", async () => {
  const db = newDb();
  await trainer(db, 10);
  const id = await saveTrainerTemplate(db, 10, "Upper/Lower", plan);
  const res = await get(db, 10, `/api/v2/trainer/templates/${id}`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { data: { id: number; name: string; methodology?: string; days: { weekday: number; name: string; muscleGroup: string; exercises: { index: number; name: string; sets: string; startWeight: string; note?: string }[] }[] } };
  assert.equal(body.data.id, id);
  assert.equal(body.data.name, "Upper/Lower");
  assert.equal(body.data.methodology, "Double progression: add reps, then weight.");
  // Sorted by weekday, with a localized day name, exactly as GET /api/v2/plan shapes days.
  assert.deepEqual(body.data.days.map((d) => d.weekday), [1, 4]);
  assert.equal(typeof body.data.days[0].name, "string");
  assert.ok(body.data.days[0].name.length > 0);
  assert.equal(body.data.days[0].muscleGroup, "Push");
  assert.deepEqual(body.data.days[0].exercises.map((e) => [e.index, e.name, e.sets, e.startWeight]), [[0, "Bench Press", "3x8-10", "60 kg"], [1, "Overhead Press", "3x8", "35 kg"]]);
  assert.equal(body.data.days[1].exercises[0].note, "Pause at the bottom");
});

test("template preview: another trainer's template is a 404, not a leak", async () => {
  const db = newDb();
  await trainer(db, 10);
  await trainer(db, 11);
  const id = await saveTrainerTemplate(db, 10, "Upper/Lower", plan);
  const res = await get(db, 11, `/api/v2/trainer/templates/${id}`);
  assert.equal(res.status, 404);
  const body = (await res.json()) as { error: { code: string } };
  assert.equal(body.error.code, "not_found");
});

test("template preview: an unknown id is a 404 and a malformed id never reaches the database", async () => {
  const db = newDb();
  await trainer(db, 10);
  assert.equal((await get(db, 10, "/api/v2/trainer/templates/999")).status, 404);
  assert.equal((await get(db, 10, "/api/v2/trainer/templates/abc")).status, 404);
});

test("template preview: a non-trainer is refused", async () => {
  const db = newDb();
  await getOrCreateUser(db, 30, 30, "en", "Solo");
  const res = await get(db, 30, "/api/v2/trainer/templates/1");
  assert.equal(res.status, 403);
});
