// Which AI work goes where. Every call has a kind (types.ts AiKind); the kind decides its tier,
// and the tier decides the provider order and which Workers AI models it may use:
//
//   light     short, low-stakes text (progress notes, weekly report text, food-text estimates):
//             Workers AI's small fast models FIRST -- on-platform, no external quota, cheap in
//             neurons -- then Groq, Gemini, OpenRouter.
//   standard  conversation (coach, onboarding interview): Groq first (fastest), Workers AI's
//             large model second, then Gemini, OpenRouter, Ollama.
//   heavy     long structured output that must be fluent Ukrainian (plans, meal plans,
//             translations): OpenRouter first (free NVIDIA models, owner decision 2026-10-29), then
//             Gemini (native JSON schema), then Groq, Workers AI.
//   vision    images (meal photos): OpenRouter first (free NVIDIA vision model), then Gemini, then
//             Workers AI's vision models.
//             Video (form check) stays Gemini-only -- nothing else in the chain accepts video.
//
// Workers AI is free up to 10,000 neurons a day per account (shared by every model); budget.ts
// keeps the Worker under that. The neuron rates below are ESTIMATES per 1M tokens, set on the
// high side so the budget errs toward stopping early. (Workers AI ids can't be smoke-tested by
// scripts/check-ai-models.mjs -- they only run through the binding; a bad id fails the call and
// workersai.ts falls to the tier's next model, then the chain to the next provider.)
import type { AiKind } from "../types";

export type AiTier = "light" | "standard" | "heavy" | "vision";

export function tierFor(kind: AiKind, hasImages: boolean): AiTier {
  if (hasImages) return "vision";
  switch (kind) {
    case "progress":
    case "report":
    case "nutrition":
      return "light";
    case "plan":
    case "meal_plan":
    case "translate":
      return "heavy";
    default:
      return "standard";
  }
}

/** Workers AI models per tier, tried in order (workersai.ts walks the list). */
export const WORKERSAI_TIER_MODELS: Record<AiTier, string[]> = {
  // [2026-10-29] GLM 4.7 Flash replaces Gemma 3 12B (gone from the Workers AI catalog) and
  // Llama 3.3 70B (205k neurons per 1M output tokens, the costliest here): multilingual, 131k
  // context, and about a sixth of Llama's output rate.
  // [2026-12-16] Qwen3 30B was retired on 2026-11-20 (410 Gone). GLM 4.7 Flash leads, with Gemma 4
  // 26B (Cloudflare's recommended small replacement, a tenth of Qwen 3.8 27B's output rate) behind it.
  light: ["@cf/zai-org/glm-4.7-flash", "@cf/google/gemma-4-26b-a4b-it"],
  standard: ["@cf/openai/gpt-oss-120b", "@cf/zai-org/glm-4.7-flash"],
  heavy: ["@cf/openai/gpt-oss-120b", "@cf/zai-org/glm-4.7-flash"],
  vision: ["@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/mistralai/mistral-small-3.1-24b-instruct"],
};

export const WORKERSAI_IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
/** Cloudflare Clef flash: yes/no, choice and score decisions (ai/clef.ts). Not a reasoning model. */
export const CLEF_MODEL = "@cf/cloudflare/clef-flash";

/** Estimated neurons per 1M input / output tokens (rounded up from the published rates). */
const NEURONS_PER_M: Record<string, { in: number; out: number }> = {
  "@cf/zai-org/glm-4.7-flash": { in: 6_000, out: 37_000 },
  "@cf/openai/gpt-oss-120b": { in: 32_000, out: 69_000 },
  "@cf/google/gemma-4-26b-a4b-it": { in: 9_100, out: 27_300 },
  "@cf/meta/llama-4-scout-17b-16e-instruct": { in: 25_000, out: 78_000 },
  "@cf/mistralai/mistral-small-3.1-24b-instruct": { in: 32_000, out: 51_000 },
  // Clef decision model ($0.038 per M input tokens, output free; $0.011 per 1,000 neurons).
  [CLEF_MODEL]: { in: 3_500, out: 0 },
};
/** Unknown models are charged at a high rate (Llama 3.3 70B's output rate), never as free. */
const UNKNOWN_RATE = { in: 32_000, out: 205_000 };
/** Whisper: neurons per audio minute (estimate). One FLUX image (4 steps, 1024²) in neurons. */
export const NEURONS_PER_AUDIO_MINUTE = 50;
export const NEURONS_PER_IMAGE = 120;
/** A vision input image counted as this many input tokens. */
const IMAGE_TOKENS = 1_600;

/** Rough token count of text (Cyrillic tokenises denser than English, so ~3 chars/token). */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3);
}

/** Estimated neurons for one generation. Reasoning models (gpt-oss, qwen3, glm) think before
 *  answering, so their visible output is doubled to cover the hidden part. */
export function estimateNeurons(model: string, inputText: string, outputText: string, images = 0): number {
  const inTokens = estimateTokens(inputText) + images * IMAGE_TOKENS;
  const outTokens = estimateTokens(outputText) * (/gpt-oss|qwen3|glm/.test(model) ? 2 : 1);
  return neuronsForTokens(model, inTokens, outTokens);
}

/** Neurons for known token counts (a provider's reported `usage`). */
export function neuronsForTokens(model: string, inTokens: number, outTokens: number): number {
  const rate = NEURONS_PER_M[model] ?? UNKNOWN_RATE;
  return Math.ceil((inTokens * rate.in + outTokens * rate.out) / 1_000_000);
}
