// Circuit breaker for one AI provider (docs/adr/0020-ai-provider-circuit-breaker.md). Pure: the
// state is a value, every transition takes `now`. ai/circuit.ts keeps one state per provider.
//
//   closed     attempts go through; failures inside `windowMs` of the first one are counted, a
//              success resets the count. `failureThreshold` of them open the circuit.
//   open       for `openMs` the provider is skipped.
//   half-open  after `openMs` attempts go through again; the first outcome decides: a success
//              closes the circuit, a failure re-opens it at once.
// "neutral" outcomes (a bad key, unusable output) say nothing about an outage and change nothing.

export interface BreakerConfig {
  failureThreshold: number;
  windowMs: number;
  openMs: number;
}

export const DEFAULT_BREAKER: BreakerConfig = { failureThreshold: 3, windowMs: 2 * 60_000, openMs: 5 * 60_000 };

export interface BreakerState {
  failures: number;
  windowStart: number;
  openUntil: number | null;
}

export type BreakerOutcome = "success" | "failure" | "neutral";

export const CLOSED: BreakerState = Object.freeze({ failures: 0, windowStart: 0, openUntil: null }) as BreakerState;

/** True while the provider must be skipped. Past `openUntil` it is half-open: not skipped. */
export function isOpen(s: BreakerState, now: number): boolean {
  return s.openUntil !== null && now < s.openUntil;
}

export function recordOutcome(s: BreakerState, outcome: BreakerOutcome, now: number, cfg: BreakerConfig = DEFAULT_BREAKER): BreakerState {
  if (outcome === "neutral") return s;
  if (outcome === "success") return CLOSED;
  if (s.openUntil !== null) {
    // A failure while open (a call that started before it opened) or half-open re-opens it.
    return { failures: cfg.failureThreshold, windowStart: now, openUntil: now + cfg.openMs };
  }
  if (s.failures === 0 || now - s.windowStart > cfg.windowMs) return { failures: 1, windowStart: now, openUntil: cfg.failureThreshold <= 1 ? now + cfg.openMs : null };
  const failures = s.failures + 1;
  return { failures, windowStart: s.windowStart, openUntil: failures >= cfg.failureThreshold ? now + cfg.openMs : null };
}
