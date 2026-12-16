// The data export carries the privacy-policy acceptance record (ADR-0019): which version, when.
import { test } from "node:test";
import assert from "node:assert/strict";
import { newDb } from "./harness";
import { getOrCreateUser } from "../src/adapters/d1/v2Users";
import { upsertWorkoutLog } from "../src/adapters/d1/v2Workouts";
import { acceptPolicy } from "../src/adapters/d1/v2Policy";
import { buildExportJson, buildExportMd } from "../src/features/export/exportData";
import { PRIVACY_POLICY_VERSION } from "../src/domain/policy";
import type { UserDoc } from "../src/types";

async function seeded(lang: "en" | "uk", accept: boolean) {
  const db = newDb();
  const user = (await getOrCreateUser(db, 1, 1, lang, "Ann")) as unknown as UserDoc;
  await upsertWorkoutLog(db, 1, "2026-09-01", 2, [{ name: "Squat", setsDone: [{ weight: 60, reps: 8 }], skipped: false }], true);
  if (accept) {
    await acceptPolicy(db, 1, PRIVACY_POLICY_VERSION);
    await db.prepare("UPDATE v2_accounts SET policyAcceptedAt = '2026-12-15T09:30:00.000Z' WHERE id = 1").run();
  }
  return { db, user };
}

test("JSON export: the accepted version and time, or nulls when never accepted", async () => {
  const a = await seeded("en", true);
  const parsed = JSON.parse((await buildExportJson(a.db, a.user)) as string);
  assert.deepEqual(parsed.privacyPolicy, { acceptedVersion: PRIVACY_POLICY_VERSION, acceptedAt: "2026-12-15T09:30:00.000Z" });
  const b = await seeded("en", false);
  assert.deepEqual(JSON.parse((await buildExportJson(b.db, b.user)) as string).privacyPolicy, { acceptedVersion: null, acceptedAt: null });
});

test("Markdown export: a summary line with the version and date, in both languages", async () => {
  const en = await seeded("en", true);
  const md = (await buildExportMd(en.db, en.user)) as string;
  assert.match(md, new RegExp(`Privacy policy: version ${PRIVACY_POLICY_VERSION}, accepted 2026-12-15`));
  const uk = await seeded("uk", true);
  assert.match((await buildExportMd(uk.db, uk.user)) as string, new RegExp(`Політика конфіденційності: версія ${PRIVACY_POLICY_VERSION}, прийнято 2026-12-15`));
  const never = await seeded("en", false);
  assert.match((await buildExportMd(never.db, never.user)) as string, /Privacy policy: not accepted/);
});
