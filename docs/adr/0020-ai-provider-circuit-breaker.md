# ADR-0020: a per-isolate circuit breaker for AI providers

- Status: accepted
- Date: 2026-12-16
- Related: [ADR-0015](0015-scheduler-runs-in-durable-objects.md) (Durable Objects), `docs/slos.md` (AI degradation)

## Context

Every AI request walks the provider chain for its tier (`src/ai/index.ts`, `chainFor`). A provider
that is down or throttled is tried again by every request, up to its own deadline, before the chain
moves on. The chain budget is 26-28 s, and Gemini alone may take 60% of what is left when it starts.
During a provider outage each user therefore waits for the same timeout before getting an answer
from the fallback, and the failing provider keeps receiving traffic it cannot serve.

## Decision

**1. A circuit breaker per provider.** The state machine is pure, in `src/domain/circuitBreaker.ts`:

<table>
<tr><th>State</th><th>Behaviour</th></tr>
<tr><td>closed</td><td>Attempts go through. Outage failures within 2 minutes of the first one are counted; a success resets the count. The third one opens the circuit.</td></tr>
<tr><td>open</td><td>For 5 minutes the provider is skipped.</td></tr>
<tr><td>half-open</td><td>After 5 minutes attempts go through again. The first outcome decides: a success closes the circuit, a failure re-opens it immediately.</td></tr>
</table>

An outage failure is a timeout, a 429, a 5xx, or a dropped connection (`classifyAiFailure` in
`src/ai/circuit.ts`). A bad key (401/403), no credits (402), an oversized request (413), and unusable
or invalid output do not say the provider is down. They change nothing.

**2. The state lives in isolate memory** (`src/ai/circuit.ts`, a module-level `Map`). The options
considered:

<table>
<tr><th>Storage</th><th>For</th><th>Against</th></tr>
<tr><td>Isolate memory (chosen)</td><td>Free: no read or write on the request path. The skip decision is synchronous.</td><td>Not shared. Each isolate learns about an outage on its own (3 failures each), and the state is lost when the isolate is evicted.</td></tr>
<tr><td>D1</td><td>Shared by every isolate.</td><td>One read on every AI request, plus a write per failure. D1 is the database we already watch for row reads and latency, and a breaker read that fails needs its own fail-open path.</td></tr>
<tr><td>A Durable Object</td><td>Shared and consistent.</td><td>One more subrequest and round trip per AI request, to a single object every request goes through, to save at most a few failed attempts per isolate.</td></tr>
</table>

The traffic is small and served by few isolates, so an isolate sees most of the requests and learns
quickly. The cost of not sharing is a few extra failed attempts per isolate per outage, which is
what happens today on every request. If traffic grows to many isolates per location, the next step
is to seed the state from the telemetry already written (`v2_ai_calls`), not a new store.

**3. When every provider in a chain is open, none is skipped.** Failing at once without trying
anything does not help the user; the chain runs as it did before the breaker existed.

**4. A skipped provider is logged as an attempt.** `v2_ai_calls` gets a row with `ok = 0`,
`latencyMs = 0`, `costMicroUsd = 0` and `reason = 'circuit_open'` (migration 0111), and
`v2_ai_usage` a failed row, so the fallback share and the provider failure counts in the owner
report and the hourly alert stay honest: the next provider is still recorded as a fallback. A skipped
row is excluded from the per-user AI rate limit (no quota was used), from the latency average, and
from the cost report's call counts.

## Consequences

- During an outage, requests after the third failure in an isolate skip the failing provider and
  reach the fallback without waiting for its timeout.
- The breaker is invisible across isolates and resets on deploy. The owner alert on the fallback
  share (`src/schedulerJobs/global.ts`) reads D1 and is not affected.
- Tests call `resetCircuits()` because the state outlives a single request.
- The thresholds (3 failures, 2 minutes, 5 minutes) are constants in `DEFAULT_BREAKER`. Change them
  there, with the unit tests in `test/ai-circuit-breaker.test.ts`.
