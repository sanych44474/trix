// The Monday nudge's leaderboard line (src/schedulerJobs/weeklyReport.ts) reports the PUBLIC rank:
// an under-16 competitor is not on the global boards (ADR-0019), so they neither push the user down
// nor appear as "X overtook you".
import { test } from "node:test";
import assert from "node:assert/strict";
import { newDb } from "./harness";
import { getOrCreateUser, getUser, patchReminders, updateUser } from "../src/adapters/d1/v2Users";
import { upsertWorkoutLog } from "../src/adapters/d1/v2Workouts";
import { weeklyReport } from "../src/schedulerJobs/weeklyReport";
import { localParts } from "../src/domain/localTime";
import type { UserPass } from "../src/schedulerJobs/userPass";
import type { UserDoc, WorkoutLogDoc } from "../src/types";

const plusDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

test("weekly nudge: an under-16 above the user is left out of the rank and the 'overtook you' name", async () => {
  const db = newDb();
  const today = localParts("UTC").date;
  const ex = [{ name: "Bench", setsDone: [{ reps: 8, weight: 50 }], skipped: false }] as unknown as WorkoutLogDoc["exercises"];
  // This week's sessions (dates from today on are all inside the week): Bob 3, Teen 2, Me 1.
  for (const [id, name, age, days] of [[1, "Me", 30, 1], [2, "Teen", 14, 2], [3, "Bob", 35, 3]] as const) {
    const u = (await getOrCreateUser(db, id, id, "en", name)) as unknown as UserDoc;
    await updateUser(db, id, { competeOptIn: true, alias: name, profile: { ...u.profile, age, timezone: "UTC" } });
    for (let d = 0; d < days; d++) await upsertWorkoutLog(db, id, plusDays(today, d), 1, ex, true);
  }
  await patchReminders(db, 1, { lastRank: 1 });
  const user = (await getUser(db, 1)) as UserDoc;
  const messages: string[] = [];
  await weeklyReport({
    env: {}, user, db, lang: "en", tz: "UTC", date: today,
    pass: { boardsByDay: new Map(), planByUser: new Map() },
    markSent: () => {},
    send: async (text: string) => { messages.push(text); return "sent"; },
    appKb: () => undefined,
  } as unknown as UserPass);
  const nudge = messages.find((m) => /overtook/.test(m));
  assert.ok(nudge, `expected an 'overtook you' line, got ${JSON.stringify(messages)}`);
  assert.match(nudge, /Bob/);
  assert.doesNotMatch(nudge, /Teen/);
  assert.match(nudge, /#2\b/, "second publicly, not third");
  assert.equal(((await getUser(db, 1)) as UserDoc).reminders?.lastRank, 2);
});
