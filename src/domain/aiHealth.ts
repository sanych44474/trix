// AI degradation level from the provider-attempt fallback share (docs/slos.md, "AI degradation"):
// over 25% is strained, over 60% degraded. The same thresholds as the owner report's verdict.

export type AiFallbackLevel = "healthy" | "strained" | "degraded";

export const FALLBACK_STRAINED = 0.25;
export const FALLBACK_DEGRADED = 0.6;
/** Below this many attempts in the window the share is too noisy to alert on. */
export const FALLBACK_MIN_ATTEMPTS = 10;

export function aiFallbackLevel(attempts: number, fallbacks: number): AiFallbackLevel {
  if (attempts < FALLBACK_MIN_ATTEMPTS) return "healthy";
  const share = fallbacks / attempts;
  if (share > FALLBACK_DEGRADED) return "degraded";
  if (share > FALLBACK_STRAINED) return "strained";
  return "healthy";
}
