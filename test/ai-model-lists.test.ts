import { test } from "node:test";
import assert from "node:assert/strict";
import { GEMINI_DEFAULT_LIGHT_MODEL, geminiFallbackModels } from "../src/ai/gemini";
import { workersaiModels, workersaiText, workersaiGenerate } from "../src/ai/workersai";
import { openrouterTextModels, openrouterVisionModels } from "../src/ai/openrouter";
import { WORKERSAI_TIER_MODELS, estimateNeurons } from "../src/ai/models";
import { ollamaModels } from "../src/ai/ollama";
import type { Env } from "../src/types";

test("Gemini: 3.5-flash-lite leads the light ladder; 2.5 models stay as the tail", () => {
  assert.equal(GEMINI_DEFAULT_LIGHT_MODEL, "gemini-3.5-flash-lite");
  const ladder = geminiFallbackModels({} as never);
  assert.equal(ladder[0], "gemini-3.5-flash-lite");
  assert.ok(ladder.includes("gemini-2.5-flash-lite") && ladder.includes("gemini-2.5-flash"));
  assert.ok(!ladder.includes("gemini-3-flash-preview"));
});

test("model lists: primary then fallbacks, env overrides, no duplicates", () => {
  assert.deepEqual(workersaiModels({}), ["@cf/openai/gpt-oss-120b", "@cf/zai-org/glm-4.7-flash"]);
  assert.deepEqual(workersaiModels({ WORKERSAI_MODEL: "@cf/x", WORKERSAI_FALLBACK_MODELS: "@cf/y, @cf/x" }), ["@cf/x", "@cf/y"]);
  assert.deepEqual(openrouterTextModels({}), ["nvidia/nemotron-3-ultra-550b-a55b:free", "nvidia/nemotron-3.5-lightning:free", "google/gemma-4-31b-it:free"]);
  assert.deepEqual(openrouterVisionModels({}), ["nvidia/nemotron-3.5-super-vl:free", "google/gemma-4-31b-it:free"]);
  assert.deepEqual(openrouterVisionModels({ OPENROUTER_VISION_MODEL: "google/gemma-4-31b-it:free" }), ["google/gemma-4-31b-it:free"]);
  assert.deepEqual(ollamaModels({}), ["gpt-oss:120b", "gpt-oss:20b"]);
});

test("Workers AI text from classic, Chat Completions and Responses-style results", () => {
  assert.equal(workersaiText({ response: " hi " }), "hi");
  assert.equal(workersaiText({ choices: [{ message: { content: "ok" } }] }), "ok");
  assert.equal(workersaiText({ output: [{ type: "reasoning", content: [{ text: "thinking" }] }, { type: "message", content: [{ type: "output_text", text: "answer" }] }] }), "answer");
  assert.equal(workersaiText({}), "");
});

test("Workers AI walks to the next model when the first returns nothing usable", async () => {
  const calls: string[] = [];
  const env = {
    AI: { run: async (m: string) => { calls.push(m); return m.includes("gpt-oss") ? { output: [] } : { response: "{\"ok\":true}" }; } },
  } as unknown as Env;
  const text = await workersaiGenerate(env, { system: "s", user: "u" });
  assert.equal(text, "{\"ok\":true}");
  assert.deepEqual(calls, ["@cf/openai/gpt-oss-120b", "@cf/zai-org/glm-4.7-flash"]);
});

test("Workers AI tiers: no Gemma 3 (left the catalog) and no Llama 3.3 70B (the costliest per output token)", () => {
  const all = Object.values(WORKERSAI_TIER_MODELS).flat();
  assert.ok(!all.includes("@cf/google/gemma-3-12b-it"));
  assert.ok(!all.includes("@cf/meta/llama-3.3-70b-instruct-fp8-fast"));
});

test("GLM 4.7 Flash has its own neuron rate and counts as a reasoning model", () => {
  const text = "x".repeat(3_000_000); // 1M tokens in, 1M visible tokens out (doubled for reasoning)
  assert.equal(estimateNeurons("@cf/zai-org/glm-4.7-flash", text, text), 6_000 + 2 * 37_000);
});

// Cloudflare retired these on 2026-11-20 (HTTP 410, error 5028):
// https://developers.cloudflare.com/changelog/ (workers-ai/2026-11-05-planned-model-deprecations)
const RETIRED_WORKERS_AI = [
  "@cf/qwen/qwen3-30b-a3b-fp8",
  "@cf/qwen/qwq-32b",
  "@cf/nvidia/nemotron-3-120b-a12b",
  "@cf/deepseek-ai/deepseek-v4-pro-0813",
  "@cf/deepseek-ai/deepseek-v4-flash-0731",
  "@cf/moonshotai/kimi-k2.6",
  "@cf/moonshotai/kimi-k2.7-code",
  "@cf/zai-org/glm-5.2",
  "@cf/zai-org/glm-5.3-flash",
  "@cf/meta/llama-3.1-8b-instruct-fp8",
  "@cf/meta/llama-3.2-1b-instruct",
  "@cf/meta/llama-3.2-3b-instruct",
];

test("Workers AI tiers: no model Cloudflare retired on 2026-11-20; light leads with GLM 4.7 Flash, Gemma 4 26B behind it", () => {
  const all = Object.values(WORKERSAI_TIER_MODELS).flat();
  for (const id of RETIRED_WORKERS_AI) assert.ok(!all.includes(id), `${id} is retired`);
  assert.deepEqual(WORKERSAI_TIER_MODELS.light, ["@cf/zai-org/glm-4.7-flash", "@cf/google/gemma-4-26b-a4b-it"]);
});

test("Gemma 4 26B has its published neuron rate (9,091 in / 27,273 out per 1M, rounded up)", () => {
  const text = "x".repeat(3_000_000); // 1M tokens in, 1M tokens out; Gemma is not a reasoning model
  assert.equal(estimateNeurons("@cf/google/gemma-4-26b-a4b-it", text, text), 9_100 + 27_300);
});

test("wrangler.toml configures no model id a provider has removed", async () => {
  const { readFileSync } = await import("node:fs");
  const toml = readFileSync("wrangler.toml", "utf8");
  // qwen/qwen3.6-27b: Groq answers 404 model_not_found and no longer lists it (checked 2026-12-16).
  for (const id of ["qwen/qwen3.6-27b", ...RETIRED_WORKERS_AI]) assert.ok(!toml.includes(`${id}"`) && !toml.includes(`${id},`), `${id} is gone`);
});
