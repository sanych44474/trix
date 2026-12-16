import type { Env } from "../types";
import { splitKeys, withKeys, type GenInput } from "./errors";
import { openaiCompatChat } from "./http";

const URL = "https://openrouter.ai/api/v1/chat/completions";

// Exported (not just local literals) so scripts/check-ai-models.mjs can smoke-test the actual
// defaults instead of hand-maintained copies that can drift out of sync — index.ts's own
// translateProviders() used to duplicate the first two of these verbatim.
//
// [2026-09-09] The previous defaults (meta-llama/llama-3.3-70b-instruct:free,
// meta-llama/llama-3.2-11b-vision-instruct:free, qwen/qwen-2.5-72b-instruct:free) all started
// 404ing — confirmed live against https://openrouter.ai/api/v1/models and a real
// chat/completions call with the actual .dev.vars key, not guessed from memory (Meta and Qwen
// pulled every :free variant of these; OpenRouter's error for the first and third even names a
// PAID replacement slug, which is exactly the wrong direction for a free-tier-only project — see
// CLAUDE.md). Replaced with models confirmed live (200, real completion) AND actually free.
// Picked nvidia/nemotron-3-super-120b-a12b:free (120B, text) as the general/translate default —
// closest size class to the old 70B pick among the free roster at the time — and
// google/gemma-4-31b-it:free for vision (Gemma is Google's own established open-model family,
// and the OpenRouter API confirms `architecture.input_modalities` includes "image"). Re-run
// `npm run check:ai-models` periodically — this free-tier roster has now visibly churned once
// already and will again.
//
// [2026-10-29] It churned again: nemotron-3-super-120b-a12b lost its :free variant (paid only now,
// per GET /api/v1/models), so every OpenRouter text call 404ed before reaching the Gemma fallback.
// The text default is now Nemotron 3 Ultra (550B MoE, 55B active), the largest free model on the
// roster; Nemotron 3.5 Lightning (30B, 3B active) is the fast fallback before Gemma. Vision is
// Nemotron 3.5 Super VL, with Gemma 4 31B behind it. All NVIDIA :free endpoints are served by
// NVIDIA alone: an account that turns on ZDR or blocks training on free models stops reaching
// them, and the chain falls to Gemma.
export const OPENROUTER_DEFAULT_MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free";
const OPENROUTER_DEFAULT_VISION_MODEL = "nvidia/nemotron-3.5-super-vl:free";
export const OPENROUTER_DEFAULT_TRANSLATE_MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free";
// [2026-10-02] A text fallback inside the tier: the :free roster churns (it has already lost every
// model once), so one 404 no longer drops the whole OpenRouter tier. OPENROUTER_FALLBACK_MODELS
// overrides.
// [2026-12-16] The paid fallback provider was removed (HTTP 402); z-ai/glm-5.3:free is the last text
// fallback, to keep some depth in a free-only chain.
const OPENROUTER_DEFAULT_FALLBACK_MODELS = ["nvidia/nemotron-3.5-lightning:free", "google/gemma-4-31b-it:free", "z-ai/glm-5.3:free"];
/** Vision models tried after the default vision model. An explicit OPENROUTER_VISION_MODEL is used alone. */
const OPENROUTER_DEFAULT_VISION_FALLBACK_MODELS = ["google/gemma-4-31b-it:free"];

/** Vision models to try in order. Exported for the model check script. */
export function openrouterVisionModels(env: { OPENROUTER_VISION_MODEL?: string }): string[] {
  return env.OPENROUTER_VISION_MODEL ? [env.OPENROUTER_VISION_MODEL] : [OPENROUTER_DEFAULT_VISION_MODEL, ...OPENROUTER_DEFAULT_VISION_FALLBACK_MODELS];
}

/** Text models to try in order (primary, then fallbacks). Exported for the model check script. */
export function openrouterTextModels(env: { OPENROUTER_MODEL?: string; OPENROUTER_FALLBACK_MODELS?: string }): string[] {
  const configured = (env.OPENROUTER_FALLBACK_MODELS ?? "").split(",").map((m) => m.trim()).filter(Boolean);
  return [...new Set([env.OPENROUTER_MODEL || OPENROUTER_DEFAULT_MODEL, ...(configured.length ? configured : OPENROUTER_DEFAULT_FALLBACK_MODELS)])];
}

// OpenRouter — OpenAI-compatible. Uses free (`:free`) models. Supports vision via a
// vision-capable free model when images are present.
export async function openrouterGenerate(env: Env, input: GenInput): Promise<string> {
  const hasImages = !!(input.images && input.images.length);
  const models = hasImages ? openrouterVisionModels(env) : openrouterTextModels(env);
  let lastErr: unknown;
  // Same budget rule as gemini.ts: once the provider's deadline passes, stop starting new models
  // so a slow OpenRouter cannot starve the providers after it in the chain.
  const overBudget = () => typeof input.deadlineMs === "number" && Date.now() >= input.deadlineMs;
  for (const model of models) {
    if (overBudget()) break;
    try {
      return await openrouterCall(env, input, model);
    } catch (err) {
      lastErr = err; // gone from the free roster, rate-limited, or unusable output → next model
    }
  }
  throw lastErr ?? new Error("OpenRouter: provider budget spent");
}

async function openrouterCall(env: Env, input: GenInput, model: string): Promise<string> {
  const hasImages = !!(input.images && input.images.length);
  const content: Record<string, unknown>[] = [{ type: "text", text: input.user }];
  for (const img of input.images ?? []) {
    content.push({
      type: "image_url",
      image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` },
    });
  }

  // NOTE: do NOT set response_format json_object — some free models (gpt-oss) return
  // empty content with it. We instruct JSON in the prompt and extract it when parsing.
  const body: Record<string, unknown> = {
    model,
    temperature: input.temperature ?? 0.7,
    messages: [
      { role: "system", content: input.system },
      { role: "user", content: hasImages ? content : input.user },
    ],
  };

  return withKeys(
    splitKeys(env.OPENROUTER_API_KEY),
    (key) => openaiCompatChat(URL, key, body, `OpenRouter ${model}`, input.timeoutMs, { "X-Title": "trix-bot" }, input.onUsage, input.onPartial),
    { attempts: input.attemptsPerKey, validate: input.validate },
  );
}
