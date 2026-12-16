// The AI price table (src/domain/aiPrices.ts): a free model is priced 0 explicitly, an unverified
// or unknown model has no cost (null, never 0), and the arithmetic is per 1M tokens.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AI_PRICES, aiCostMicroUsd, type AiPriceTable } from "../src/domain/aiPrices";

test("the table is dated and versioned", () => {
  assert.match(AI_PRICES.asOf, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(Number.isInteger(AI_PRICES.version) && AI_PRICES.version >= 1);
});

test("Workers AI models cost 0 (the daily budget keeps them inside the free allocation), tokens or not", () => {
  assert.equal(aiCostMicroUsd("workersai", "@cf/openai/gpt-oss-120b", 1000, 500), 0);
  assert.equal(aiCostMicroUsd("workersai", "@cf/zai-org/glm-4.7-flash", undefined, undefined), 0);
});

test("OpenRouter :free variants cost 0; a paid OpenRouter model is unknown", () => {
  assert.equal(aiCostMicroUsd("openrouter", "nvidia/nemotron-3-ultra-550b-a55b:free", 900, 100), 0);
  assert.equal(aiCostMicroUsd("openrouter", "anthropic/some-paid-model", 900, 100), null);
});

test("unverified paid prices and unknown models give null, not 0", () => {
  assert.equal(aiCostMicroUsd("gemini", "gemini-3.5-flash-lite", 1000, 100), null);
  assert.equal(aiCostMicroUsd("groq", "openai/gpt-oss-120b", 1000, 100), null);
  assert.equal(aiCostMicroUsd("ollama", "gpt-oss:120b", 1000, 100), null, "a legacy stored provider is unknown, not free and not a crash");
  assert.equal(aiCostMicroUsd("gemini", "never-heard-of-it", 1000, 100), null);
});

test("a priced model: USD per 1M tokens times tokens is micro-USD; missing tokens make it unknown", () => {
  const table: AiPriceTable = {
    asOf: "2026-01-01",
    version: 1,
    rules: [{ provider: "groq", match: (m) => m === "paid-model", price: { inputPerM: 0.15, outputPerM: 0.6 } }],
  };
  assert.equal(aiCostMicroUsd("groq", "paid-model", 1_000, 2_000, table), 1_000 * 0.15 + 2_000 * 0.6);
  assert.equal(aiCostMicroUsd("groq", "paid-model", 1_000, undefined, table), null);
  assert.equal(aiCostMicroUsd("groq", "paid-model", undefined, undefined, table), null);
});
