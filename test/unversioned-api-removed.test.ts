// ADR-0006: the unversioned /api/* surface the retired legacy shell called is gone. Through the real
// Worker entry, anything under /api/ that is not /api/v2/ is a 404 not_found envelope, while the
// /api/v2 routes that reuse the same handlers answer exactly as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index";
import { getOrCreateUser } from "../src/adapters/d1/v2Users";
import { newDb } from "./harness";
import type { Env } from "../src/types";

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const envFor = (db: ReturnType<typeof newDb>) => ({ DB: db, ALLOW_DEBUG_USER: "1", TELEGRAM_BOT_TOKEN: "1:t" }) as unknown as Env;
const quiet = () => {
  const l = console.log;
  console.log = () => {};
  return () => { console.log = l; };
};

test("unversioned /api/*: every former legacy route is a 404 not_found envelope through the Worker", async () => {
  const db = newDb();
  await getOrCreateUser(db, 9401, 9401, "en", "T");
  const env = envFor(db);
  const cases: [string, string][] = [
    ["GET", "/api/dashboard"],
    ["POST", "/api/log"],
    ["GET", "/api/photo?id=1"],
    ["GET", "/api/workout/today"],
    ["GET", "/api/plan"],
    ["POST", "/api/settings"],
    ["GET", "/api/trainer/profile"],
    ["GET", "/api/owner/report"],
    ["GET", "/api/never-existed"],
  ];
  const restore = quiet();
  try {
    for (const [method, path] of cases) {
      const url = `https://w.example${path}${path.includes("?") ? "&" : "?"}debugUser=9401`;
      const res = await worker.fetch(new Request(url, { method, ...(method === "POST" ? { body: "{}" } : {}) }), env, ctx);
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.deepEqual(await res.json(), { error: { code: "not_found", message: "Route not found", retryable: false } }, `${method} ${path}`);
    }
  } finally {
    restore();
  }
});

test("/api/v2 is unchanged: the dashboard answers 200 for a user and 401 without one", async () => {
  const db = newDb();
  await getOrCreateUser(db, 9402, 9402, "en", "T");
  const env = envFor(db);
  const restore = quiet();
  try {
    const ok = await worker.fetch(new Request("https://w.example/api/v2/dashboard?debugUser=9402"), env, ctx);
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as { data: { viewer: { id: number } } }).data.viewer.id, 9402);

    const anon = await worker.fetch(new Request("https://w.example/api/v2/dashboard"), env, ctx);
    assert.equal(anon.status, 401);
    assert.equal(((await anon.json()) as { error: { code: string } }).error.code, "unauthorized");

    const quickLog = await worker.fetch(new Request("https://w.example/api/v2/log"), env, ctx);
    assert.equal(quickLog.status, 401, "a v2 route that reuses a former legacy handler still authenticates");
  } finally {
    restore();
  }
});
