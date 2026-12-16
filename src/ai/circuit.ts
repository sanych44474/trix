// Per-isolate circuit breakers for the AI providers (docs/adr/0020-ai-provider-circuit-breaker.md).
// The state machine is domain/circuitBreaker.ts; this file holds one state per provider in
// module memory and decides which errors count as an outage.
import type { AiProvider } from "../types";
import { CLOSED, isOpen, recordOutcome, type BreakerOutcome, type BreakerState } from "../domain/circuitBreaker";
import { RateLimitError } from "./errors";

const states = new Map<AiProvider, BreakerState>();

export function circuitOpen(provider: AiProvider, now = Date.now()): boolean {
  return isOpen(states.get(provider) ?? CLOSED, now);
}

/** An outage signal: a timeout, a 429 or 5xx, or a dropped connection. A bad key (401/403), no
 *  credits (402), an oversized request (413) or unusable output says nothing about an outage. */
export function classifyAiFailure(err: unknown): BreakerOutcome {
  if (err instanceof RateLimitError) return err.status === 429 || err.status >= 500 ? "failure" : "neutral";
  if (err instanceof TypeError) return "failure";
  const name = err instanceof Error ? err.name : "";
  const msg = err instanceof Error ? err.message : String(err);
  if (name === "TimeoutError" || name === "AbortError" || /timeout|timed out/i.test(msg)) return "failure";
  if (/\b5\d\d\b:/.test(msg)) return "failure";
  if (/network|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg)) return "failure";
  return "neutral";
}

export function recordProviderOutcome(provider: AiProvider, err: unknown | null, now = Date.now()): void {
  const outcome: BreakerOutcome = err === null ? "success" : classifyAiFailure(err);
  states.set(provider, recordOutcome(states.get(provider) ?? CLOSED, outcome, now));
}

/** Tests only: forget every provider's state. */
export function resetCircuits(): void {
  states.clear();
}
