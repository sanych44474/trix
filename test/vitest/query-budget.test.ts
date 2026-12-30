// Performance budget for the Mini App dashboard (ADR-0022): how many round-trips and statements one
// dashboard load sends to D1, and that none of them scans a whole table. The dashboard is the first
// screen of every session, so a stray extra query here costs every user on every open. The ceilings sit
// just above today's numbers: a change that adds queries has to raise them on purpose, in review.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { buildDashboardPayload } from "../../src/adapters/d1/dashboardReader";
import { getOrCreateUser, getUser, updateUser } from "../../src/adapters/d1/v2Users";
import { setActivePlan } from "../../src/adapters/d1/v2Plans";
import { upsertStrengthRecord, upsertWorkoutLog } from "../../src/adapters/d1/v2Workouts";
import { appendMeals } from "../../src/adapters/d1/v2Nutrition";
import { recordDailyCheckin, upsertBodyLog } from "../../src/adapters/d1/v2Tracking";
import { localParts } from "../../src/domain/localTime";
import { isoDaysBefore, isoWeekdayOf } from "../../src/domain/dashboardPayload";
import type { PlanDoc, Weekday } from "../../src/types";
import { countingDb } from "./countingDb";

const today = localParts("UTC").date;
const weekday: Weekday = isoWeekdayOf(today);
const weekAgo = isoDaysBefore(today, 7);
const ID = 9301;

async function seed() {
  await getOrCreateUser(env.DB, ID, ID, "en", "Budget");
  await updateUser(env.DB, ID, { profile: { name: "Budget", timezone: "UTC", trainingWeekdays: [weekday], goalWeight: 75 }, nutrition: { calories: 2200, protein: 160, fats: 70, carbs: 230 } });
  const plan: PlanDoc = {
    userId: ID, active: true, status: "active",
    split: [{ weekday, muscleGroup: "Push", exercises: [{ name: "Bench Press", sets: "4x8", startWeight: "60 kg", technique: "controlled" }] }],
    nutrition: { calories: 2200, protein: 160, fats: 70, carbs: 230 }, supplements: [], methodology: "Linear progression",
    generatedAt: new Date("2026-01-01T00:00:00.000Z"), schemaVersion: 1,
  };
  await setActivePlan(env.DB, plan);
  for (const d of [today, weekAgo]) {
    await upsertWorkoutLog(env.DB, ID, d, isoWeekdayOf(d), [{ name: "Bench Press", skipped: false, setsDone: [{ reps: 8, weight: 60 }, { reps: 8, weight: 60 }] }], true);
    await upsertStrengthRecord(env.DB, ID, "Bench Press", { metric: "reps", weight: 60, reps: 8 }, d);
    await upsertBodyLog(env.DB, ID, d, { weight: 80, measurements: { waist: 83 } });
  }
  await appendMeals(env.DB, ID, today, [{ desc: "chicken + rice", kcal: 900, protein: 90, fats: 20, carbs: 100 }]);
  await recordDailyCheckin(env.DB, ID, today, 8, 8, 2);
}

async function loadDashboard() {
  await seed();
  const user = await getUser(env.DB, ID);
  const { db, log } = countingDb(env.DB);
  await buildDashboardPayload(db, user!);
  return log;
}

describe("dashboard load: D1 budget", () => {
  it("sends at most the budgeted round-trips and statements", async () => {
    const log = await loadDashboard();
    expect(log.trips).toBeLessThanOrEqual(BUDGET.trips);
    expect(log.statements).toBeLessThanOrEqual(BUDGET.statements);
  });

  it("never scans a whole table: every read uses an index", async () => {
    const log = await loadDashboard();
    const scans: string[] = [];
    const seen = new Set<string>();
    for (const q of log.queries) {
      if (!/^\s*(SELECT|WITH)/i.test(q.sql) || seen.has(q.sql)) continue;
      seen.add(q.sql);
      const plan = await env.DB.prepare(`EXPLAIN QUERY PLAN ${q.sql}`).bind(...q.args).all<{ detail: string }>();
      for (const row of plan.results) {
        // "SCAN t" is a full table scan; "SCAN t USING ... INDEX" is an index walk and "SCAN CONSTANT ROW" is a SELECT of scalar subqueries; both are fine.
        if (/^SCAN /.test(row.detail) && !/USING|CONSTANT ROW/.test(row.detail)) scans.push(`${row.detail}  <=  ${q.sql.replace(/\s+/g, " ").slice(0, 120)}`);
      }
    }
    console.log(`distinct dashboard reads: ${seen.size}, full scans: ${scans.length}`);
    expect(scans).toEqual([]);
  });
});

/** Ceilings: measured 11 round-trips and 18 statements when this budget was set (ADR-0022), one of headroom each. */
const BUDGET = { trips: 12, statements: 20 };
