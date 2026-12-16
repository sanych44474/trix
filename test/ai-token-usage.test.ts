// Input/output token capture per provider (src/ai/http.ts, gemini.ts, workersai.ts) and its
// persistence with an estimated cost on v2_ai_calls, through a real Mini App request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openaiCompatChat } from "../src/ai/http";
import { geminiGenerate } from "../src/ai/gemini";
import { workersaiGenerate } from "../src/ai/workersai";
import type { TokenUsage } from "../src/ai/errors";
import { handleV2Api } from "../src/webapp/v2Api";
import { getOrCreateUser } from "../src/adapters/d1/v2Users";
import { resetCircuits } from "../src/ai/circuit";
import { newDb } from "./harness";
import type { Env } from "../src/types";

async function withFetch<T>(impl: typeof fetch, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}

test("OpenAI-compatible (Groq, OpenRouter, Ollama): prompt and completion tokens, with the model", async () => {
  const seen: TokenUsage[] = [];
  await withFetch((async () => Response.json({
    model: "served/model",
    choices: [{ message: { content: "hi" } }],
    usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
  })) as typeof fetch, () => openaiCompatChat("https://x", "k", { model: "asked/model" }, "T", 1000, undefined, (u) => seen.push(u)));
  assert.deepEqual(seen, [{ model: "asked/model", inputTokens: 11, outputTokens: 7, totalTokens: 18 }]);
});

test("OpenAI-compatible streaming: the usage chunk (or Groq's x_groq.usage) is captured", async () => {
  const sse = (events: unknown[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
  const seen: TokenUsage[] = [];
  await withFetch((async () => sse([
    { choices: [{ delta: { content: "he" } }] },
    { choices: [{ delta: { content: "llo" } }], x_groq: { usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } } },
  ])) as typeof fetch, () => openaiCompatChat("https://x", "k", { model: "m" }, "T", 1000, undefined, (u) => seen.push(u), () => {}));
  assert.deepEqual(seen.at(-1), { model: "m", inputTokens: 5, outputTokens: 2, totalTokens: 7 });
});

test("Gemini: prompt and candidate (plus thinking) tokens, with the model that answered", async () => {
  const seen: TokenUsage[] = [];
  const env = { GEMINI_API_KEY: "k" } as unknown as Env;
  await withFetch((async () => Response.json({
    candidates: [{ content: { parts: [{ text: "ok" }] } }],
    usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 9, thoughtsTokenCount: 3, totalTokenCount: 52 },
  })) as typeof fetch, () => geminiGenerate(env, { system: "s", user: "u", model: "gemini-3.5-flash-lite", maxModels: 1, onUsage: (u) => seen.push(u) }));
  assert.deepEqual(seen, [{ model: "gemini-3.5-flash-lite", inputTokens: 40, outputTokens: 12, totalTokens: 52 }]);
});

test("Workers AI: the usage block of the binding's answer", async () => {
  const seen: TokenUsage[] = [];
  const env = { AI: { run: async () => ({ response: "ok", usage: { prompt_tokens: 30, completion_tokens: 6, total_tokens: 36 } }) } } as unknown as Env;
  await workersaiGenerate(env, { system: "s", user: "u", workersaiModels: ["@cf/qwen/qwen3-30b-a3b-fp8"], onUsage: (u) => seen.push(u) });
  assert.deepEqual(seen, [{ model: "@cf/qwen/qwen3-30b-a3b-fp8", inputTokens: 30, outputTokens: 6, totalTokens: 36 }]);
});

test("production path: a coach question answered by Workers AI stores input/output tokens and cost 0", async () => {
  resetCircuits();
  const db = newDb();
  const USER = 7301;
  await getOrCreateUser(db, USER, USER, "en", "Solo");
  const run = async (model: string) => {
    if (model.includes("clef")) throw new Error("clef down");
    return { response: JSON.stringify({ reply: "Keep the form tight.", actions: [] }), usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 } };
  };
  const env = { DB: db, ALLOW_DEBUG_USER: "1", TELEGRAM_BOT_TOKEN: "test", AI: { run } } as unknown as Env;
  const request = new Request(`https://example.test/api/v2/coach/ask?debugUser=${USER}`, {
    method: "POST",
    headers: { "Idempotency-Key": "token-usage-0001" },
    body: JSON.stringify({ question: "how do I squat deeper?" }),
  });
  const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
  const response = await withFetch((async () => { throw new Error("no network in tests"); }) as typeof fetch, () => handleV2Api(request, new URL(request.url), env, ctx));
  assert.equal(response.status, 200);
  const rows = db.dump<{ provider: string; ok: number; inputTokens: number | null; outputTokens: number | null; tokens: number | null; costMicroUsd: number | null }>(
    "SELECT provider, ok, inputTokens, outputTokens, tokens, costMicroUsd FROM v2_ai_calls WHERE ok = 1",
  );
  assert.ok(rows.length >= 1, "the coach answer wrote a successful attempt");
  assert.deepEqual({ ...rows[0] }, { provider: "workersai", ok: 1, inputTokens: 120, outputTokens: 30, tokens: 150, costMicroUsd: 0 });
});
