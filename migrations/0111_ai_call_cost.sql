-- Per-attempt AI token split and estimated cost, on v2_ai_calls: the table with one row per
-- provider attempt that already carries tokens, latency and wasFallback (v2_ai_usage has the
-- model but no tokens or fallback flag). The old total `tokens` column stays.
--   inputTokens / outputTokens: what the provider reported; NULL when it reported nothing.
--   costMicroUsd: estimated cost in millionths of a USD from src/domain/aiPrices.ts at write time;
--                 NULL when the model has no verified price (unknown is not free). REAL so a
--                 fraction of a micro-dollar does not round a paid call down to 0.
--   reason: NULL for a real attempt; 'circuit_open' when the circuit breaker skipped the
--           provider (docs/adr/0020-ai-provider-circuit-breaker.md).
-- Schema only.
ALTER TABLE v2_ai_calls ADD COLUMN inputTokens INTEGER;
ALTER TABLE v2_ai_calls ADD COLUMN outputTokens INTEGER;
ALTER TABLE v2_ai_calls ADD COLUMN costMicroUsd REAL;
ALTER TABLE v2_ai_calls ADD COLUMN reason TEXT;
