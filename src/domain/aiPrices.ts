// AI price table: provider + model -> USD per 1M input / output tokens, used to estimate each
// provider attempt's cost when it is written (v2_ai_calls.costMicroUsd).
//
// PRICES MUST BE VERIFIED AGAINST THE PROVIDER'S PRICING PAGE BEFORE ANYONE RELIES ON THEM, and
// `asOf` / `version` bumped when a row changes. Rules:
//   - A model that is free for this account is priced 0 explicitly, with the reason.
//   - A paid price that has not been verified is `null` (TODO: verify). Never a guess.
//   - A model with no rule is unknown: its cost is null, never 0. Unknown is not free.
//
// Verified 2026-12-16:
//   - Workers AI: "a total of 10,000 Neurons per day at no charge", then $0.011 / 1,000 Neurons
//     (developers.cloudflare.com/workers-ai/platform/pricing/). ai/budget.ts caps the Worker's
//     daily spend at that free allocation, so every Workers AI call costs 0.
//   - OpenRouter `:free` variants are served "without cost" (openrouter.ai/docs, model variants:
//     free). A paid OpenRouter model has no rule here.
// Not verified (null): Gemini and Groq (the price depends on whether the key's project is on the
// free tier or billed), Ollama Cloud (a subscription, not a per-token price).
import type { AiProvider } from "../types";

export interface AiPrice {
  inputPerM: number; // USD per 1M input tokens
  outputPerM: number; // USD per 1M output tokens
}

export interface AiPriceRule {
  provider: AiProvider;
  match: (model: string) => boolean;
  price: AiPrice | null; // null = known model, price not verified
}

export interface AiPriceTable {
  asOf: string; // YYYY-MM-DD the rows were last checked
  version: number;
  rules: AiPriceRule[];
}

const FREE: AiPrice = { inputPerM: 0, outputPerM: 0 };
const is = (...ids: string[]) => (model: string) => ids.includes(model);

export const AI_PRICES: AiPriceTable = {
  asOf: "2026-12-16",
  version: 1,
  rules: [
    { provider: "workersai", match: (m) => m.startsWith("@cf/"), price: FREE },
    { provider: "openrouter", match: (m) => m.endsWith(":free"), price: FREE },
    // TODO: verify — free tier or billed project decides the price (ai.google.dev/pricing).
    { provider: "gemini", match: is("gemini-3.5-flash-lite", "gemini-2.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash", "gemini-3.8-flash"), price: null },
    // TODO: verify — free or developer tier decides the price (groq.com/pricing).
    { provider: "groq", match: is("openai/gpt-oss-120b", "openai/gpt-oss-20b"), price: null },
    // TODO: verify — Ollama Cloud is sold as a subscription with usage limits, not per token.
    { provider: "ollama", match: is("gpt-oss:120b", "gpt-oss:20b"), price: null },
  ],
};

/** Estimated cost of one attempt in micro-USD (millionths of a dollar), or null when unknown: no
 *  rule, an unverified price, or a paid price without both token counts. A free model is 0 with
 *  or without token counts. */
export function aiCostMicroUsd(
  provider: string,
  model: string,
  inputTokens: number | undefined,
  outputTokens: number | undefined,
  table: AiPriceTable = AI_PRICES,
): number | null {
  const rule = table.rules.find((r) => r.provider === provider && r.match(model));
  const price = rule?.price;
  if (!price) return null;
  if (price.inputPerM === 0 && price.outputPerM === 0) return 0;
  if (inputTokens == null || outputTokens == null) return null;
  // USD per 1M tokens x tokens = millionths of a USD.
  return inputTokens * price.inputPerM + outputTokens * price.outputPerM;
}
