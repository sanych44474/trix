// Recorded privacy-policy acceptance (ADR-0019). Through the path production takes: handleV2Api,
// which authenticates, claims the Idempotency-Key and wraps the reply in the v2 envelope.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { handleV2Api } from "../src/webapp/v2Api";
import { getOrCreateUser } from "../src/adapters/d1/v2Users";
import { deleteUserData } from "../src/adapters/d1/v2Account";
import { getPolicyAcceptance } from "../src/adapters/d1/v2Policy";
import { PRIVACY_POLICY_VERSION } from "../src/domain/policy";
import { newDb } from "./harness";
import type { Env } from "../src/types";

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const USER = 9301;

async function setup() {
  const db = newDb();
  await getOrCreateUser(db, USER, USER, "en", "Ann");
  // No WORKER_URL: the ?debugUser dev sign-in is live, as in test/v2-api.test.ts.
  const env = { DB: db, ALLOW_DEBUG_USER: "1", TELEGRAM_BOT_TOKEN: "test" } as unknown as Env;
  const call = async (method: string, path: string, body?: unknown, key?: string) => {
    const request = new Request(`https://example.test${path}?debugUser=${USER}`, {
      method,
      ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) } } : {}),
    });
    const response = await handleV2Api(request, new URL(request.url), env, ctx);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return { db, call };
}

type Policy = { version: string; acceptedVersion: string | null; acceptedAt: string | null; url: string };
const policyOf = (body: Record<string, unknown>) => ((body.data as { viewer: { policy: Policy } }).viewer.policy);

test("dashboard: a new account sees the current version, not yet accepted, with the page link", async () => {
  const { call } = await setup();
  const r = await call("GET", "/api/v2/dashboard");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(policyOf(r.body), {
    version: PRIVACY_POLICY_VERSION,
    acceptedVersion: null,
    acceptedAt: null,
    url: "https://example.test/privacy.html",
  });
});

test("accept: stores the version and time; the dashboard then reports it", async () => {
  const { db, call } = await setup();
  const r = await call("POST", "/api/v2/policy/accept", { version: PRIVACY_POLICY_VERSION }, "policy-accept-0001");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const stored = await getPolicyAcceptance(db, USER);
  assert.equal(stored?.version, PRIVACY_POLICY_VERSION);
  assert.ok(stored?.at && !Number.isNaN(Date.parse(stored.at)));
  const p = policyOf((await call("GET", "/api/v2/dashboard")).body);
  assert.equal(p.acceptedVersion, PRIVACY_POLICY_VERSION);
  assert.equal(p.acceptedAt, stored?.at);
  assert.deepEqual((r.body.data as { policy: Policy }).policy, p, "the accept reply carries the same status");
});

test("accept is idempotent: accepting the same version again keeps the first time", async () => {
  const { db, call } = await setup();
  await call("POST", "/api/v2/policy/accept", { version: PRIVACY_POLICY_VERSION });
  const first = await getPolicyAcceptance(db, USER);
  await db.prepare("UPDATE v2_accounts SET policyAcceptedAt = '2026-01-01T00:00:00.000Z' WHERE id = ?").bind(USER).run();
  const again = await call("POST", "/api/v2/policy/accept", { version: PRIVACY_POLICY_VERSION });
  assert.equal(again.status, 200);
  assert.equal((await getPolicyAcceptance(db, USER))?.at, "2026-01-01T00:00:00.000Z");
  assert.ok(first?.at);
});

test("accept rejects a bad body or a version that is not the current one", async () => {
  const { db, call } = await setup();
  for (const body of [{}, { version: 5 }, { version: "" }, "not json"]) {
    const r = await call("POST", "/api/v2/policy/accept", body);
    assert.equal(r.status, 400, `${JSON.stringify(body)} -> ${JSON.stringify(r.body)}`);
    assert.equal((r.body.error as { code: string }).code, "validation_error");
  }
  const old = await call("POST", "/api/v2/policy/accept", { version: "2020-01-01" });
  assert.equal(old.status, 409, "an old screen must not record a version the person did not see");
  assert.equal((old.body.error as { code: string }).code, "conflict");
  assert.equal(await getPolicyAcceptance(db, USER).then((a) => a?.version ?? null), null);
  const get = await call("GET", "/api/v2/policy/accept");
  assert.equal(get.status, 405);
});

test("accept needs a signed-in account", async () => {
  const db = newDb();
  const env = { DB: db, WORKER_URL: "https://example.test", TELEGRAM_BOT_TOKEN: "test" } as unknown as Env;
  const request = new Request("https://example.test/api/v2/policy/accept", { method: "POST", body: JSON.stringify({ version: PRIVACY_POLICY_VERSION }), headers: { "content-type": "application/json" } });
  const response = await handleV2Api(request, new URL(request.url), env, ctx);
  assert.equal(response.status, 401);
});

test("erasure: the acceptance lives on the account row and goes with it", async () => {
  const { db, call } = await setup();
  await call("POST", "/api/v2/policy/accept", { version: PRIVACY_POLICY_VERSION });
  await deleteUserData({ DB: db } as unknown as Env, USER);
  assert.equal(await getPolicyAcceptance(db, USER), null);
});

test("public/privacy.html shows the current version as its date", () => {
  const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "public", "privacy.html"), "utf8");
  assert.match(html, new RegExp(`Last updated: ${PRIVACY_POLICY_VERSION}\\.`));
});
