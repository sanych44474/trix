// The quick log (/api/v2/log, kinds "workout" and "cardio") finishes a workout the same way the full
// save does: it runs completeWorkout, so records/PRs, badges, the level, the trainer's "your client
// trained" message and the squad PR post all happen. Before, it wrote the log row and a strength
// record straight to D1 and none of that ran.
import assert from "node:assert/strict";
import test from "node:test";
import { handleV2Api } from "../src/webapp/v2Api";
import { getOrCreateUser, getUser, updateUser } from "../src/adapters/d1/v2Users";
import { linkClient } from "../src/adapters/d1/v2Trainer";
import { getWorkoutLog, upsertStrengthRecord } from "../src/adapters/d1/v2Workouts";
import { localParts } from "../src/domain/localTime";
import { newDb } from "./harness";
import type { Env, UserDoc } from "../src/types";

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const TRAINER = 8801;
const CLIENT = 8802;

async function setup() {
  const db = newDb();
  await getOrCreateUser(db, TRAINER, TRAINER, "en", "Coach");
  await updateUser(db, TRAINER, { role: "trainer" });
  await getOrCreateUser(db, CLIENT, CLIENT, "en", "Client");
  await linkClient(db, CLIENT, TRAINER);
  await updateUser(db, CLIENT, { role: "client", trainerId: TRAINER });
  const env = { DB: db, ALLOW_DEBUG_USER: "1", TELEGRAM_BOT_TOKEN: "1:t" } as unknown as Env;
  const client = (await getUser(db, CLIENT)) as UserDoc;
  return { db, env, today: localParts(client.profile.timezone).date };
}

/** POST /api/v2/log through the production pipeline, with Telegram answering 200 to every send. */
async function quickLog(env: Env, body: Record<string, unknown>, key: string, sends: string[]) {
  const request = new Request(`https://example.test/api/v2/log?debugUser=${CLIENT}`, {
    method: "POST",
    headers: { "content-type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(body),
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (new URL(String(url)).hostname === "api.telegram.org") {
      sends.push(String(JSON.parse(String(init.body)).chat_id));
      return Response.json({ ok: true, result: { message_id: 1 } });
    }
    throw new Error("no network in tests");
  }) as typeof fetch;
  try {
    const response = await handleV2Api(request, new URL(request.url), env, ctx);
    assert.equal(response.status, 200);
    return (await response.json() as { data: Record<string, unknown> }).data;
  } finally {
    globalThis.fetch = realFetch;
  }
}

const count = async (env: Env, sql: string, ...args: unknown[]) =>
  (await env.DB.prepare(sql).bind(...args).first<{ n: number }>())?.n ?? 0;

test("quick strength log: a heavier-than-ever set is a PR and earns first_pr once; a retry with the same Idempotency-Key changes nothing", async () => {
  const { db, env, today } = await setup();
  await upsertStrengthRecord(db, CLIENT, "Bench Press", { metric: "reps", weight: 80, reps: 5 }, "2026-01-05");
  const sends: string[] = [];
  const body = { kind: "workout", name: "Bench Press", sets: 3, reps: 5, weight: 100 };

  const first = await quickLog(env, body, "quick-log-pr-0001", sends);
  assert.equal(first.ok, true);
  assert.equal(first.exercises, 1, "the response keeps its shape");
  const rec = await db.prepare("SELECT bestWeight FROM v2_strength_records WHERE accountId = ? AND exercise = ?").bind(CLIENT, "Bench Press").first<{ bestWeight: number }>();
  assert.equal(rec?.bestWeight, 100);
  assert.equal(((await getUser(db, CLIENT)) as UserDoc).reminders?.prCount, 1, "the PR is counted");
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM v2_achievements WHERE accountId = ? AND code = 'first_pr'", CLIENT), 1);
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM v2_achievements WHERE accountId = ? AND code = 'first_workout'", CLIENT), 1);

  const retry = await quickLog(env, body, "quick-log-pr-0001", sends);
  assert.deepEqual(retry, first, "the retry replays the first answer");
  assert.equal(((await getUser(db, CLIENT)) as UserDoc).reminders?.prCount, 1, "the retry does not count the PR again");
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM v2_achievements WHERE accountId = ?", CLIENT), 2, "no extra badges");
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM v2_notifications WHERE kind = 'trainer_workout_done'"), 1);
  assert.deepEqual(sends, [String(TRAINER)], "one message, to the trainer");
  assert.equal((await getWorkoutLog(db, CLIENT, today))?.completed, true);
});

test("quick strength log: the client's trainer is told once per day, and a second quick log keeps the first exercise without counting its PR again", async () => {
  const { db, env, today } = await setup();
  await upsertStrengthRecord(db, CLIENT, "Squat", { metric: "reps", weight: 100, reps: 5 }, "2026-01-05");
  const sends: string[] = [];

  await quickLog(env, { kind: "workout", name: "Squat", sets: 2, reps: 5, weight: 110 }, "quick-log-tr-0001", sends);
  await quickLog(env, { kind: "workout", name: "Plank row", sets: 2, reps: 10, weight: 20 }, "quick-log-tr-0002", sends);

  const log = await getWorkoutLog(db, CLIENT, today);
  assert.deepEqual(log?.exercises.map((e) => e.name), ["Squat", "Plank row"], "the quick log merges into the day");
  assert.equal(((await getUser(db, CLIENT)) as UserDoc).reminders?.prCount, 1, "the Squat PR from the first quick log is not counted again");
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM v2_notifications WHERE kind = 'trainer_workout_done' AND accountId = ?", TRAINER), 1);
  assert.deepEqual(sends, [String(TRAINER)]);
});

test("cardio quick log: completes the day through the same use case (record, badge, trainer message)", async () => {
  const { db, env, today } = await setup();
  const sends: string[] = [];

  const out = await quickLog(env, { kind: "cardio", key: "row", text: "20 min" }, "quick-log-cardio-01", sends);
  assert.equal(out.ok, true);
  const log = await getWorkoutLog(db, CLIENT, today);
  assert.equal(log?.completed, true);
  assert.equal(log?.exercises.length, 1);
  const name = log!.exercises[0]!.name;
  const rec = await db.prepare("SELECT metric, bestSeconds FROM v2_strength_records WHERE accountId = ? AND exercise = ?").bind(CLIENT, name).first<{ metric: string; bestSeconds: number }>();
  assert.deepEqual({ ...rec }, { metric: "time", bestSeconds: 1200 },"the cardio record is kept like a full save keeps it");
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM v2_achievements WHERE accountId = ? AND code = 'first_workout'", CLIENT), 1);
  assert.deepEqual(sends, [String(TRAINER)]);
});
