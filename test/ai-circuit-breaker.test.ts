// The provider circuit breaker: the pure state machine (src/domain/circuitBreaker.ts) and its
// wiring in the AI chain (src/ai/index.ts), where a skipped provider is still logged as an
// attempt with reason "circuit_open".
import { test } from "node:test";
import assert from "node:assert/strict";
import { CLOSED, DEFAULT_BREAKER, isOpen, recordOutcome, type BreakerState } from "../src/domain/circuitBreaker";
import { newDb } from "./harness";
import { aiText } from "../src/ai/index";
import { resetCircuits } from "../src/ai/circuit";
import { aiAttemptCountForUserSince } from "../src/adapters/d1/v2AiTelemetry";
import { getOrCreateUser } from "../src/adapters/d1/v2Users";
import type { Env } from "../src/types";

const cfg = { failureThreshold: 3, windowMs: 60_000, openMs: 300_000 };
const fail = (s: BreakerState, now: number) => recordOutcome(s, "failure", now, cfg);

test("closed until N consecutive failures inside the window, then open for M", () => {
  let s = CLOSED;
  s = fail(s, 0);
  s = fail(s, 1_000);
  assert.equal(isOpen(s, 1_000), false);
  s = fail(s, 2_000);
  assert.equal(isOpen(s, 2_000), true);
  assert.equal(isOpen(s, 2_000 + cfg.openMs - 1), true);
  assert.equal(isOpen(s, 2_000 + cfg.openMs), false, "half-open after the cool-down: one trial goes through");
});

test("failures spread wider than the window do not open it", () => {
  let s = CLOSED;
  s = fail(s, 0);
  s = fail(s, 30_000);
  s = fail(s, 70_000); // the window restarted at 70 s: one failure
  assert.equal(isOpen(s, 70_000), false);
});

test("a success resets the count; a neutral outcome changes nothing", () => {
  let s = fail(fail(CLOSED, 0), 1);
  s = recordOutcome(s, "success", 2, cfg);
  s = fail(fail(s, 3), 4);
  assert.equal(isOpen(s, 4), false);
  const before = fail(fail(CLOSED, 0), 1);
  assert.deepEqual(recordOutcome(before, "neutral", 2, cfg), before);
});

test("half-open: a failed trial re-opens at once, a successful one closes", () => {
  let s = fail(fail(fail(CLOSED, 0), 1), 2);
  const t = 2 + cfg.openMs;
  assert.equal(isOpen(recordOutcome(s, "failure", t, cfg), t), true);
  s = recordOutcome(s, "success", t, cfg);
  assert.deepEqual(s, CLOSED);
});

test("the default is documented: 3 failures in 2 minutes open the circuit for 5 minutes", () => {
  assert.deepEqual(DEFAULT_BREAKER, { failureThreshold: 3, windowMs: 120_000, openMs: 300_000 });
});

test("chain: after 3 Groq 503s Groq is skipped, logged as circuit_open, and not charged to the user", async () => {
  resetCircuits();
  const db = newDb();
  await getOrCreateUser(db, 42, 42, "en", "Solo");
  const realFetch = globalThis.fetch;
  let groqHits = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (new URL(url).hostname === "api.groq.com") {
      groqHits++;
      return new Response("overloaded", { status: 503 });
    }
    if (url.includes("generativelanguage")) {
      return Response.json({
        candidates: [{ content: { parts: [{ text: "ok" }] } }],
        usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 20, totalTokenCount: 70 },
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  try {
    const env = { GEMINI_API_KEY: "g", GROQ_API_KEY: "q" } as unknown as Env;
    for (let i = 0; i < 4; i++) assert.equal(await aiText(env, { system: "s", user: `u${i}`, kind: "coach", db, userId: 42 }), "ok");
    assert.equal(groqHits, 3, "the 4th request skips Groq");
    const rows = db.dump<{ provider: string; ok: number; reason: string | null; wasFallback: number; inputTokens: number | null; outputTokens: number | null; tokens: number | null }>(
      "SELECT provider, ok, reason, wasFallback, inputTokens, outputTokens, tokens FROM v2_ai_calls ORDER BY id",
    );
    const skipped = rows.filter((r) => r.reason === "circuit_open");
    assert.equal(skipped.length, 1);
    assert.equal(skipped[0].provider, "groq");
    assert.equal(skipped[0].ok, 0);
    const failed = rows.filter((r) => r.provider === "groq" && r.reason === null);
    assert.equal(failed.length, 3);
    assert.ok(failed.every((r) => r.ok === 0), "a failed attempt is recorded as ok = 0");
    const last = rows[rows.length - 1];
    assert.equal(last.provider, "gemini");
    assert.equal(last.wasFallback, 1, "Gemini still counts as a fallback when Groq was skipped");
    assert.deepEqual([last.inputTokens, last.outputTokens, last.tokens], [50, 20, 70]);
    const since = new Date(Date.now() - 60_000).toISOString();
    assert.equal(await aiAttemptCountForUserSince(db, 42, since), rows.length - 1, "the skipped attempt burns no quota");
  } finally {
    globalThis.fetch = realFetch;
    resetCircuits();
  }
});

test("only outage signals count: 429, 5xx, timeouts and dropped connections", async () => {
  const { classifyAiFailure } = await import("../src/ai/circuit");
  const { RateLimitError } = await import("../src/ai/errors");
  assert.equal(classifyAiFailure(new RateLimitError(429, "slow down")), "failure");
  assert.equal(classifyAiFailure(new RateLimitError(503, "down")), "failure");
  assert.equal(classifyAiFailure(new Error("Gemini gemini-3.5-flash-lite 500: internal")), "failure");
  assert.equal(classifyAiFailure(new Error("Workers AI timeout after 8000ms")), "failure");
  assert.equal(classifyAiFailure(new TypeError("fetch failed")), "failure");
  assert.equal(classifyAiFailure(new RateLimitError(401, "bad key")), "neutral");
  assert.equal(classifyAiFailure(new Error("AI returned unparseable JSON")), "neutral");
});
