import { verifyItems } from "../features/nutrition/verifyItems";
import { getWorkoutLog } from "../adapters/d1/v2Workouts";
import { rawTelegramApi } from "../adapters/telegram/rawApi";
import { completeWorkout, type WorkoutSaveEntry } from "../features/workout/completeWorkout";
import { addWater, recordDailyCheckin, upsertBodyLog, upsertStepLog } from "../adapters/d1/v2Tracking";
import { appendMeals } from "../adapters/d1/v2Nutrition";
import { aiJSON } from "../ai/index";
import { nutritionSystem, NUTRITION_SCHEMA, type NutritionEstimate } from "../ai/prompts";
import { localParts } from "../domain/localTime";
import { parseMeasurements, parseWorkoutText } from "../domain/workoutText";
import { CARDIO_TYPES, cardioName } from "../domain/cardioPlan";
import { cleanAi } from "../locales/i18n";
import { miniAppUser } from "./auth";
import { quickLog } from "./bodySchemas";
import { readBody } from "./validate";
import { logError, logInfo } from "../log";
import type { Env, MealEntry, SetEntry, UserDoc, Weekday } from "../types";

type QuickLogBody = {
  kind?: string;
  ml?: number;
  name?: string;
  sets?: number;
  weight?: number;
  reps?: number;
  text?: string;
  key?: string;
  steps?: number;
  energy?: number;
  sleep?: number;
  stress?: number;
};

/** A quick-logged exercise finishes the day like a full save (completeWorkout: records, badges,
 * level, the trainer's message, the squad PR post). It MERGES into today's log: the same-named
 * exercise is replaced, the day's other exercises and notes are kept and not scored again. */
async function completeQuickLog(env: Env, user: UserDoc, today: string, weekday: Weekday, entries: WorkoutSaveEntry[]): Promise<Response> {
  const existing = await getWorkoutLog(env.DB, user._id, today);
  const names = new Set(entries.map((e) => e.name));
  const keep = (existing?.exercises ?? []).filter((e) => !names.has(e.name));
  // Completed even when the day was a skip placeholder: a day that now holds real sets is a workout.
  await completeWorkout(env, user, entries, { date: today, weekday, rawText: existing?.notes, keep, api: rawTelegramApi(env) });
  return Response.json({ ok: true, exercises: keep.length + entries.length });
}

/** Shared Mini App quick-log use case. Legacy /api/log and versioned /api/v2/log use this seam. */
export async function handleQuickLogApi(req: Request, url: URL, env: Env): Promise<Response> {
  const user = await miniAppUser(req, url, env);
  if (!user) return new Response("unauthorized", { status: 401 });

  const parsed = await readBody(req, quickLog);
  if (!parsed.ok) return parsed.response;
  const body: QuickLogBody = parsed.value;

  const { date: today, weekday } = localParts(user.profile.timezone);
  try {
    if (body.kind === "water") {
      const add = Math.round(Number(body.ml));
      if (!Number.isFinite(add) || add <= 0 || add > 3000) return new Response("bad request", { status: 400 });
      const total = await addWater(env.DB, user._id, today, add);
      return Response.json({ ok: true, ml: total });
    }

    if (body.kind === "workout") {
      const name = String(body.name ?? "").trim().slice(0, 80);
      const sets = Math.round(Number(body.sets));
      const reps = Math.round(Number(body.reps));
      const weight = Number(body.weight) || 0;
      if (!name || !(sets >= 1 && sets <= 20) || !(reps >= 1 && reps <= 1000) || weight < 0 || weight > 1000) {
        return new Response("bad request", { status: 400 });
      }
      return await completeQuickLog(env, user, today, weekday as Weekday, [{ name, sets: Array.from({ length: sets }, () => ({ weight, reps })) }]);
    }

    // Cardio quick log (bot: survey.ts handleCardioLog): the chosen type's name prefixes the typed
    // "time/distance" text, and the line must carry a duration or a distance.
    if (body.kind === "cardio") {
      const key = String(body.key ?? "");
      const text = String(body.text ?? "").trim().slice(0, 120);
      if (!CARDIO_TYPES.some((c) => c.key === key) || !text) return new Response("bad request", { status: 400 });
      const name = key === "other" ? "" : cardioName(user.lang, key);
      const parsed = parseWorkoutText(name ? `${name} ${text}` : text).filter((s) => (s.seconds ?? 0) > 0 || (s.meters ?? 0) > 0);
      if (!parsed.length) return Response.json({ ok: false, reason: "unreadable" });
      const byName = new Map<string, SetEntry[]>();
      for (const s of parsed) {
        const arr = byName.get(s.exercise) ?? [];
        arr.push({
          reps: s.reps,
          weight: s.weight,
          ...(typeof s.seconds === "number" ? { seconds: s.seconds } : {}),
          ...(typeof s.meters === "number" ? { meters: s.meters } : {}),
        });
        byName.set(s.exercise, arr);
      }
      return await completeQuickLog(env, user, today, weekday as Weekday, [...byName].map(([exName, sets]) => ({ name: exName, sets })));
    }

    if (body.kind === "steps") {
      const steps = Math.round(Number(body.steps));
      if (!Number.isFinite(steps) || steps < 0 || steps > 200000) return new Response("bad request", { status: 400 });
      await upsertStepLog(env.DB, user._id, today, steps);
      return Response.json({ ok: true, steps });
    }

    if (body.kind === "measure") {
      const text = String(body.text ?? "").trim().slice(0, 200);
      const { weight, measurements } = parseMeasurements(text);
      if (weight === undefined && Object.keys(measurements).length === 0) return Response.json({ ok: false, reason: "unreadable" });
      await upsertBodyLog(env.DB, user._id, today, { ...(weight !== undefined ? { weight } : {}), measurements });
      return Response.json({ ok: true, weight: weight ?? null, measurements });
    }

    if (body.kind === "checkin") {
      const c = (v: unknown) => { const n = Math.round(Number(v)); return n >= 1 && n <= 5 ? n : 0; };
      const energy = c(body.energy), sleep = c(body.sleep), stress = c(body.stress);
      if (!energy || !sleep || !stress) return new Response("bad request", { status: 400 });
      await recordDailyCheckin(env.DB, user._id, today, energy, sleep, stress);
      logInfo("checkin_submitted", {});
      return Response.json({ ok: true });
    }

    if (body.kind === "food") {
      const text = String(body.text ?? "").trim().slice(0, 500);
      if (!text) return new Response("bad request", { status: 400 });
      const est = await aiJSON<NutritionEstimate>(env, {
        system: nutritionSystem(user.lang),
        user: text,
        schema: NUTRITION_SCHEMA,
        temperature: 0.3,
        kind: "nutrition",
        db: env.DB,
        userId: user._id,
        // Only an estimate with at least one real item is worth replaying from the cache.
        cacheIf: (est) => ((est as NutritionEstimate).items ?? []).some((i) => Number(i.kcal) > 0),
      });
      // Same database check as the chat and photo paths: the AI's macros are recomputed from the
      // user's corrections / USDA / Open Food Facts when the portion is known.
      const { final } = await verifyItems(env.DB, env, user._id, (est.items ?? []).filter((i) => Number(i.kcal) > 0));
      const items: MealEntry[] = final.filter((i) => i.kcal > 0).map((i) => ({ ...i, desc: cleanAi(i.desc) }));
      if (!items.length) return Response.json({ ok: false, reason: "unreadable" });
      await appendMeals(env.DB, user._id, today, items);
      logInfo("nutrition_logged", { method: "text" });
      const kcal = items.reduce((sum, item) => sum + item.kcal, 0);
      return Response.json({ ok: true, items: items.map((item) => ({ desc: item.desc, kcal: item.kcal })), kcal });
    }
  } catch (err) {
    logError("api/log", err, { userId: user._id });
    return new Response("error", { status: 500 });
  }
  return new Response("bad request", { status: 400 });
}
