// AI telemetry: usage and per-call logs (v2_ai_usage, v2_ai_calls), error events
// (v2_error_events), and the AI response cache (v2_ai_cache).
import type { AiKind, AiProvider, AiUsageDoc } from "../../types";
import { nowIso, type DB } from "./shared";

/** Prepared-statement builder so the AI orchestrator can flush all per-attempt telemetry
 * in ONE db.batch round-trip instead of awaiting two INSERTs per provider attempt. */
export function aiUsageStmt(db: DB, u: Omit<AiUsageDoc, "ts">): D1PreparedStatement {
  return db
    .prepare("INSERT INTO v2_ai_usage (accountId, provider, kind, model, ok, date, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(u.userId ?? null, u.provider, u.kind, u.model, u.ok ? 1 : 0, u.date, nowIso());
}

export async function aiUsageSince(
  db: DB,
  sinceIso: string,
): Promise<{ provider: string; kind: string; ok: boolean }[]> {
  const r = await db
    .prepare("SELECT provider, kind, ok FROM v2_ai_usage WHERE createdAt >= ?")
    .bind(sinceIso)
    .all<{ provider: string; kind: string; ok: number }>();
  return (r.results ?? []).map((x) => ({ provider: x.provider, kind: x.kind, ok: !!x.ok }));
}

/** Bounded AI/error summary for one daily_metrics rollup day (roadmap item 4) — the *Since
 * variants above are open-ended (through now), which is wrong for backfilling a past day. */
export async function aiAndErrorStatsBetween(db: DB, fromIso: string, toExclusiveIso: string): Promise<{ providerAttempts: number; fallbackAttempts: number; errorEvents: number }> {
  const [usage, fallbacks, errors] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS c FROM v2_ai_usage WHERE createdAt >= ? AND createdAt < ?").bind(fromIso, toExclusiveIso).first<{ c: number }>(),
    db.prepare("SELECT COALESCE(SUM(wasFallback), 0) AS c FROM v2_ai_calls WHERE createdAt >= ? AND createdAt < ?").bind(fromIso, toExclusiveIso).first<{ c: number }>(),
    db.prepare("SELECT COUNT(*) AS c FROM v2_error_events WHERE createdAt >= ? AND createdAt < ?").bind(fromIso, toExclusiveIso).first<{ c: number }>(),
  ]);
  return { providerAttempts: usage?.c ?? 0, fallbackAttempts: fallbacks?.c ?? 0, errorEvents: errors?.c ?? 0 };
}

// ---------- ai call logs (per-attempt telemetry) ----------

/** Prepared-statement builder — see aiUsageStmt. `costMicroUsd` null = no verified price (domain/aiPrices.ts);
 * `reason` 'circuit_open' = the circuit breaker skipped the provider (no call was made). */
export function aiCallStmt(
  db: DB,
  c: {
    userId?: number; provider: AiProvider; kind: AiKind; latencyMs: number; tokens?: number; wasFallback: boolean;
    ok?: boolean; inputTokens?: number; outputTokens?: number; costMicroUsd?: number | null; reason?: "circuit_open";
  },
): D1PreparedStatement {
  return db
    .prepare(
      "INSERT INTO v2_ai_calls (accountId, provider, kind, latencyMs, tokens, ok, wasFallback, inputTokens, outputTokens, costMicroUsd, reason, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      c.userId ?? null, c.provider, c.kind, Math.round(c.latencyMs), c.tokens ?? null, c.ok === false ? 0 : 1, c.wasFallback ? 1 : 0,
      c.inputTokens ?? null, c.outputTokens ?? null, c.costMicroUsd ?? null, c.reason ?? null, nowIso(),
    );
}

/** Provider attempts and fallback attempts since `sinceIso` (docs/slos.md ai_fallback_attempt_share). */
export async function aiFallbackShareSince(db: DB, sinceIso: string): Promise<{ attempts: number; fallbacks: number }> {
  const r = await db
    .prepare("SELECT COUNT(*) AS attempts, COALESCE(SUM(wasFallback), 0) AS fallbacks FROM v2_ai_calls WHERE createdAt >= ?")
    .bind(sinceIso)
    .first<{ attempts: number; fallbacks: number }>();
  return { attempts: r?.attempts ?? 0, fallbacks: r?.fallbacks ?? 0 };
}

/** Per-account AI calls and estimated cost since `sinceIso`, with the account's role and active
 * trainer (domain/aiCost.ts rolls it up). Calls with no account (system calls) come back as one
 * row with accountId null. Skipped (circuit_open) attempts are not calls and are left out. */
export async function aiCostByAccountSince(
  db: DB,
  sinceIso: string,
): Promise<{ accountId: number | null; role: string | null; trainerId: number | null; calls: number; costMicroUsd: number; unknownCalls: number }[]> {
  const r = await db
    .prepare(
      `SELECT c.accountId AS accountId, a.role AS role,
              (SELECT trainerId FROM v2_trainer_relationships WHERE clientId = c.accountId AND status = 'active' LIMIT 1) AS trainerId,
              COUNT(*) AS calls,
              COALESCE(SUM(c.costMicroUsd), 0) AS costMicroUsd,
              SUM(CASE WHEN c.costMicroUsd IS NULL THEN 1 ELSE 0 END) AS unknownCalls
       FROM v2_ai_calls c LEFT JOIN v2_accounts a ON a.id = c.accountId
       WHERE c.createdAt >= ? AND c.reason IS NULL
       GROUP BY c.accountId`,
    )
    .bind(sinceIso)
    .all<{ accountId: number | null; role: string | null; trainerId: number | null; calls: number; costMicroUsd: number; unknownCalls: number }>();
  return (r.results ?? []).map((x) => ({ ...x, costMicroUsd: x.costMicroUsd ?? 0, unknownCalls: x.unknownCalls ?? 0 }));
}

export async function aiCallStatsSince(
  db: DB,
  sinceIso: string,
): Promise<{ provider: string; calls: number; fallbacks: number; avgLatencyMs: number; tokens: number }[]> {
  const r = await db
    .prepare(
      `SELECT provider,
              COUNT(*) AS calls,
              SUM(wasFallback) AS fallbacks,
              AVG(CASE WHEN reason IS NULL THEN latencyMs END) AS avgLatency,
              COALESCE(SUM(tokens), 0) AS tokens
       FROM v2_ai_calls WHERE createdAt >= ? GROUP BY provider`,
    )
    .bind(sinceIso)
    .all<{ provider: string; calls: number; fallbacks: number; avgLatency: number; tokens: number }>();
  return (r.results ?? []).map((x) => ({
    provider: x.provider,
    calls: x.calls,
    fallbacks: x.fallbacks ?? 0,
    avgLatencyMs: Math.round(x.avgLatency ?? 0),
    tokens: x.tokens ?? 0,
  }));
}

/** Count of provider ATTEMPTS (not logical calls — a single fallback chain writes one row per
 * provider tried) by one user since `sinceIso`. Used for the per-user AI rate limit — counting
 * attempts rather than top-level calls is deliberate: a user's request that falls back through
 * 3 providers really did burn 3 providers' worth of shared quota, which is exactly what the
 * limit exists to protect. */
export async function aiAttemptCountForUserSince(db: DB, userId: number, sinceIso: string): Promise<number> {
  const r = await db
    .prepare("SELECT COUNT(*) AS c FROM v2_ai_calls WHERE accountId = ? AND createdAt >= ? AND reason IS NULL")
    .bind(userId, sinceIso)
    .first<{ c: number }>();
  return r?.c ?? 0;
}

/** Same rollup as aiCallStatsSince, grouped by task (AiKind) instead of provider — surfaces
 * which KIND of call is actually driving token spend (e.g. a runaway prompt in one flow),
 * which the provider-only breakdown above can't show. */
export async function aiTokensByKindSince(
  db: DB,
  sinceIso: string,
): Promise<{ kind: string; calls: number; tokens: number }[]> {
  const r = await db
    .prepare(
      `SELECT kind, COUNT(*) AS calls, COALESCE(SUM(tokens), 0) AS tokens
       FROM v2_ai_calls WHERE createdAt >= ? GROUP BY kind ORDER BY tokens DESC`,
    )
    .bind(sinceIso)
    .all<{ kind: string; calls: number; tokens: number }>();
  return (r.results ?? []).map((x) => ({ kind: x.kind, calls: x.calls, tokens: x.tokens ?? 0 }));
}

// ---------- error logs (AI failures for the owner report) ----------

export async function recordError(
  db: DB,
  e: { userId?: number; kind: string; errorType: string; message?: string },
): Promise<void> {
  // 500 (was 200) to leave room for the AI orchestrator's per-attempt trail (provider:reason for
  // every provider tried, not just the last one) — the owner report's own display already
  // slices this down to 80 chars, so a longer stored message only helps someone querying
  // v2_error_events directly to debug a "why did the whole chain fail" incident.
  await db
    .prepare("INSERT INTO v2_error_events (accountId, kind, errorType, message, createdAt) VALUES (?, ?, ?, ?, ?)")
    .bind(e.userId ?? null, e.kind, e.errorType, e.message?.slice(0, 500) ?? null, nowIso())
    .run();
}

/** What the Android app reported since `sinceIso` (kind "native", see webapp/miscApi.ts): totals, how many
 * were crashes (the app prefixes a saved crash with "Crash:"), and the most frequent messages with how
 * many people each one hit. */
export async function androidErrorSummary(
  db: DB,
  sinceIso: string,
  limit = 5,
): Promise<{ total: number; crashes: number; people: number; top: { message: string; n: number; people: number }[] }> {
  const [totals, top] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN message LIKE 'Crash:%' THEN 1 ELSE 0 END), 0) AS crashes, COUNT(DISTINCT accountId) AS people
         FROM v2_error_events WHERE kind = 'native' AND createdAt >= ?`,
      )
      .bind(sinceIso)
      .first<{ total: number; crashes: number; people: number }>(),
    db
      .prepare(
        `SELECT COALESCE(message, '') AS message, COUNT(*) AS n, COUNT(DISTINCT accountId) AS people
         FROM v2_error_events WHERE kind = 'native' AND createdAt >= ? GROUP BY message ORDER BY n DESC, MAX(createdAt) DESC LIMIT ?`,
      )
      .bind(sinceIso, limit)
      .all<{ message: string; n: number; people: number }>(),
  ]);
  return { total: totals?.total ?? 0, crashes: totals?.crashes ?? 0, people: totals?.people ?? 0, top: top.results ?? [] };
}

export async function errorStatsSince(
  db: DB,
  sinceIso: string,
): Promise<{ kind: string; errorType: string; n: number }[]> {
  const r = await db
    .prepare("SELECT kind, errorType, COUNT(*) AS n FROM v2_error_events WHERE createdAt >= ? GROUP BY kind, errorType ORDER BY n DESC")
    .bind(sinceIso)
    .all<{ kind: string; errorType: string; n: number }>();
  return (r.results ?? []).map((x) => ({ kind: x.kind, errorType: x.errorType, n: x.n }));
}

export async function recentErrors(
  db: DB,
  sinceIso: string,
  limit = 6,
): Promise<{ kind: string; errorType: string; message: string | null; ts: string }[]> {
  const r = await db
    .prepare("SELECT kind, errorType, message, createdAt AS ts FROM v2_error_events WHERE createdAt >= ? ORDER BY createdAt DESC LIMIT ?")
    .bind(sinceIso, limit)
    .all<{ kind: string; errorType: string; message: string | null; ts: string }>();
  return r.results ?? [];
}

export async function getAiCache(db: DB, key: string): Promise<string | null> {
  const r = await db
    .prepare("SELECT response FROM v2_ai_cache WHERE key = ? AND expiresAt > ?")
    .bind(key, nowIso())
    .first<{ response: string }>();
  return r?.response ?? null;
}

/** Prepared-statement builder so the orchestrator can piggyback the cache write onto its
 * one-batch telemetry flush (no extra round trip). */
export function aiCacheStmt(db: DB, key: string, response: string, ttlMs: number): D1PreparedStatement {
  return db
    .prepare("INSERT OR REPLACE INTO v2_ai_cache (key, response, expiresAt) VALUES (?, ?, ?)")
    .bind(key, response, new Date(Date.now() + ttlMs).toISOString());
}

export async function pruneAiCache(db: DB): Promise<void> {
  await db.prepare("DELETE FROM v2_ai_cache WHERE expiresAt <= ?").bind(nowIso()).run();
}

// ---------- rest timers (one pending nudge per user, delivered by the minute cron) ----------
