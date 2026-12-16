// The data export used to leave out progress photos entirely. The Markdown/JSON now list them, and
// the photos themselves are sent to the user's own Telegram chat (R2 originals as documents, older
// Telegram-only ones re-sent by file_id), in groups of at most 10. No public URL is involved.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { newDb } from "./harness";
import { getOrCreateUser } from "../src/adapters/d1/v2Users";
import { addProgressPhoto } from "../src/adapters/d1/v2Tracking";
import { upsertWorkoutLog } from "../src/adapters/d1/v2Workouts";
import { buildExportJson, buildExportMd } from "../src/features/export/exportData";
import { MAX_EXPORT_PHOTOS, deliverExportPhotos } from "../src/features/export/exportPhotos";
import { handleSettingsApi } from "../src/webapp/settingsApi";
import type { Env, UserDoc } from "../src/types";

type Db = ReturnType<typeof newDb>;
type Call = { method: string; form?: FormData; json?: Record<string, unknown> };

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

// Fake Telegram: records every Bot API call; `refuse` decides which calls fail.
function fakeTelegram(refuse: (c: Call) => boolean = () => false): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const method = String(url).split("/").pop() as string;
    const body = init?.body;
    const call: Call = body instanceof FormData ? { method, form: body } : { method, json: JSON.parse(String(body ?? "{}")) };
    calls.push(call);
    if (refuse(call)) return Response.json({ ok: false, error_code: 400, description: "Bad Request" }, { status: 400 });
    return Response.json({ ok: true, result: {} });
  }) as typeof fetch;
  return calls;
}

// Fake R2: objects by key; a key listed in `broken` throws on read.
function fakeBucket(keys: string[], broken: string[] = []): R2Bucket {
  return {
    get: async (key: string) => {
      if (broken.includes(key)) throw new Error("r2 down");
      if (!keys.includes(key)) return null;
      return { body: new Response(new Uint8Array([1, 2, 3])).body, httpMetadata: { contentType: "image/png" } };
    },
  } as unknown as R2Bucket;
}

function envFor(db: Db, bucket?: R2Bucket): Env {
  return { DB: db, TELEGRAM_BOT_TOKEN: "t", ALLOW_DEBUG_USER: "1", R2_PHOTOS: bucket } as unknown as Env;
}

async function seedUser(db: Db, id: number, lang: "en" | "uk" = "en"): Promise<UserDoc> {
  return (await getOrCreateUser(db, id, id, lang, "Ann")) as unknown as UserDoc;
}

async function addStored(db: Db, id: number, key: string, takenAt: string) {
  await db.prepare("INSERT INTO v2_progress_photos (accountId, objectKey, takenAt) VALUES (?, ?, ?)").bind(id, key, takenAt).run();
}

function day(n: number): string {
  return new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString();
}

test("buildExportMd: lists progress photos by date; photos alone are exportable data", async () => {
  const db = newDb();
  const user = await seedUser(db, 1);
  await addStored(db, 1, "photos/1/a", "2026-09-01T08:00:00.000Z");
  const md = (await buildExportMd(db, user)) as string;
  assert.ok(md, "a user whose only data is a photo still gets an export");
  assert.match(md, /## Progress photos/);
  assert.match(md, /- 2026-09-01/);
});

test("buildExportMd: says how many photos were sent to the chat, and omits the section without photos", async () => {
  const db = newDb();
  const user = await seedUser(db, 2);
  await addStored(db, 2, "photos/2/a", "2026-09-01T08:00:00.000Z");
  await addStored(db, 2, "photos/2/b", "2026-09-02T08:00:00.000Z");
  assert.match((await buildExportMd(db, user, { photosSent: 2 })) as string, /2 of 2 photos were sent to this chat/);
  const other = await seedUser(db, 3);
  await upsertWorkoutLog(db, 3, "2026-09-01", 2, [{ name: "Squat", setsDone: [{ weight: 60, reps: 8 }], skipped: false }], true);
  const plain = (await buildExportMd(db, other)) as string;
  assert.ok(plain);
  assert.doesNotMatch(plain, /Progress photos/);
});

test("buildExportJson: has progressPhotos (date + id, no storage handles) and the sent count", async () => {
  const db = newDb();
  const user = await seedUser(db, 4);
  await addStored(db, 4, "photos/4/secret-key", "2026-09-01T08:00:00.000Z");
  await addProgressPhoto(db, 4, "tg-file-id-1");
  const json = (await buildExportJson(db, user, { photosSent: 1 })) as string;
  const parsed = JSON.parse(json) as { progressPhotos: Array<Record<string, unknown>>; progressPhotosSent: number | null };
  assert.equal(parsed.progressPhotos.length, 2);
  assert.ok(parsed.progressPhotos.every((p) => typeof p.takenAt === "string" && typeof p.id === "number"));
  assert.equal(parsed.progressPhotosSent, 1);
  assert.doesNotMatch(json, /secret-key|tg-file-id-1/, "internal object keys / Telegram file ids must not leak into the export");
});

test("deliverExportPhotos: R2 originals go out as one document group, legacy file ids as one photo group", async () => {
  const db = newDb();
  const user = await seedUser(db, 5);
  await addStored(db, 5, "photos/5/a", day(1));
  await addStored(db, 5, "photos/5/b", day(2));
  await addProgressPhoto(db, 5, "tg-old");
  await addProgressPhoto(db, 5, "tg-old-2");
  const calls = fakeTelegram();
  const sent = await deliverExportPhotos(envFor(db, fakeBucket(["photos/5/a", "photos/5/b"])), user);
  assert.equal(sent, 4);
  assert.deepEqual(calls.map((c) => c.method), ["sendMediaGroup", "sendMediaGroup"]);
  const docs = calls[0];
  assert.equal(docs.form?.get("chat_id"), String(user.chatId));
  const media = JSON.parse(String(docs.form?.get("media"))) as Array<{ type: string; media: string }>;
  assert.deepEqual(media.map((m) => m.type), ["document", "document"]);
  assert.ok(docs.form?.get("f0") instanceof Blob);
  const legacy = calls[1].json as { media: Array<{ type: string; media: string }> };
  assert.deepEqual(legacy.media.map((m) => m.type), ["photo", "photo"]);
  assert.deepEqual(legacy.media.map((m) => m.media).sort(), ["tg-old", "tg-old-2"]);
});

test("deliverExportPhotos: more than 10 stored photos are split into groups of at most 10", async () => {
  const db = newDb();
  const user = await seedUser(db, 6);
  const keys: string[] = [];
  for (let i = 0; i < 12; i++) { keys.push(`photos/6/${i}`); await addStored(db, 6, keys[i], day(i)); }
  const calls = fakeTelegram();
  const sent = await deliverExportPhotos(envFor(db, fakeBucket(keys)), user);
  assert.equal(sent, 12);
  assert.deepEqual(calls.map((c) => c.method), ["sendMediaGroup", "sendMediaGroup"]);
  assert.deepEqual(calls.map((c) => (JSON.parse(String(c.form?.get("media"))) as unknown[]).length), [10, 2]);
});

test("deliverExportPhotos: a single photo goes out as a plain document (a media group needs 2+)", async () => {
  const db = newDb();
  const user = await seedUser(db, 7);
  await addStored(db, 7, "photos/7/a", day(1));
  const calls = fakeTelegram();
  assert.equal(await deliverExportPhotos(envFor(db, fakeBucket(["photos/7/a"])), user), 1);
  assert.deepEqual(calls.map((c) => c.method), ["sendDocument"]);
});

test("deliverExportPhotos: one unreadable R2 photo is skipped, the rest still go out", async () => {
  const db = newDb();
  const user = await seedUser(db, 8);
  for (const k of ["a", "b", "c"]) await addStored(db, 8, `photos/8/${k}`, day(k.charCodeAt(0)));
  const calls = fakeTelegram();
  const bucket = fakeBucket(["photos/8/a", "photos/8/c"], ["photos/8/b"]);
  assert.equal(await deliverExportPhotos(envFor(db, bucket), user), 2);
  const media = JSON.parse(String(calls[0].form?.get("media"))) as unknown[];
  assert.equal(media.length, 2);
});

test("deliverExportPhotos: a refused group falls back to one by one, so one bad photo does not drop the rest", async () => {
  const db = newDb();
  const user = await seedUser(db, 9);
  await addProgressPhoto(db, 9, "good-1");
  await addProgressPhoto(db, 9, "stale");
  await addProgressPhoto(db, 9, "good-2");
  const calls = fakeTelegram((c) => c.method === "sendMediaGroup" || (c.method === "sendPhoto" && c.json?.photo === "stale"));
  const sent = await deliverExportPhotos(envFor(db), user);
  assert.equal(sent, 2);
  assert.deepEqual(calls.map((c) => c.method), ["sendMediaGroup", "sendPhoto", "sendPhoto", "sendPhoto"]);
});

test("deliverExportPhotos: caps at the newest MAX_EXPORT_PHOTOS", async () => {
  const db = newDb();
  const user = await seedUser(db, 10);
  const total = MAX_EXPORT_PHOTOS + 5;
  const keys: string[] = [];
  for (let i = 0; i < total; i++) { keys.push(`photos/10/${i}`); await addStored(db, 10, keys[i], day(i)); }
  fakeTelegram();
  const sent = await deliverExportPhotos(envFor(db, fakeBucket(keys)), user);
  assert.equal(sent, MAX_EXPORT_PHOTOS);
});

test("deliverExportPhotos: no photos -> no Telegram call", async () => {
  const db = newDb();
  const user = await seedUser(db, 11);
  const calls = fakeTelegram();
  assert.equal(await deliverExportPhotos(envFor(db), user), 0);
  assert.equal(calls.length, 0);
});

function exportReq(env: Env, id: number, body: Record<string, unknown>) {
  const p = `/api/settings?debugUser=${id}`;
  return handleSettingsApi(new Request(`https://x${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), new URL(`https://x${p}`), env);
}

test("settings export: photos are sent to the chat before the document, and the file reports the count", async () => {
  const db = newDb();
  await seedUser(db, 12);
  await addStored(db, 12, "photos/12/a", day(1));
  await addStored(db, 12, "photos/12/b", day(2));
  const calls = fakeTelegram();
  const res = await exportReq(envFor(db, fakeBucket(["photos/12/a", "photos/12/b"])), 12, { action: "export" });
  assert.deepEqual(await res.json(), { ok: true });
  assert.deepEqual(calls.map((c) => c.method), ["sendMediaGroup", "sendDocument"]);
  const file = calls[1].form?.get("document") as File;
  assert.match(await file.text(), /2 of 2 photos were sent to this chat/);
});

test("settings export: a download sends no photos to Telegram and says so in the file", async () => {
  const db = newDb();
  await seedUser(db, 13);
  await addStored(db, 13, "photos/13/a", day(1));
  const calls = fakeTelegram();
  const res = await exportReq(envFor(db, fakeBucket(["photos/13/a"])), 13, { action: "export", delivery: "download" });
  assert.equal(calls.length, 0);
  assert.match(await res.text(), /Photos on record: 1/);
});
