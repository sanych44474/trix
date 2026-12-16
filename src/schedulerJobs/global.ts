// Account-wide scheduler jobs (owner alerts, leaderboard cache, pruning, metrics rollup,
// stale drafts, AI model watch) and the cron dead-man switch. Split out of scheduler.ts.
import { sendBestEffort } from "../adapters/telegram/rawApi";
import { pruneInbox } from "../adapters/d1/v2Inbox";
import { learnUnknownExercises } from "../features/exercise/muscleLearning";
import { rollupDailyMetrics } from "./dailyMetricsRollup";
import { sweepStaleDrafts, type Deliver } from "../features/plan/staleDrafts";
import { weeklyModelCheck } from "./aiModelWatch";
import { isoDateMinus } from "../features/gamification/boards";
import type { Env } from "../types";
import { appMarkup } from "../notify/appKeyboard";
import { t } from "../locales/i18n";
import { getOwnerChatId, getAlertState, setAlertState, pruneOldLogs, getSetting, setSetting } from "../adapters/d1/v2Admin";
import { errorStatsSince, aiUsageSince, aiFallbackShareSince, pruneAiCache } from "../adapters/d1/v2AiTelemetry";
import { aiFallbackLevel } from "../domain/aiHealth";
import { pruneNotificationOutbox } from "../adapters/d1/v2Notifications";
import { pruneIdempotencyKeys } from "../adapters/d1/v2Idempotency";
import { computeBoards } from "../features/gamification/boards";
import { logSchedulerError, type Sender } from "./shared";
import { runOncePer } from "./runOncePer";
import { isDurable, notify } from "../notify/notify";

// Push the owner an alert when something operationally wrong is happening (no need to open /report).
// Each alert type is throttled to once per hour via config.alertState so it never spams.
/** How the stale-draft sweep delivers: through the notification outbox when there is an env (a
 * failed send retries and a block is recorded), and straight through the bot otherwise (a test
 * stand-in with no env). */
export function draftDeliver(db: D1Database, bot: Sender, env?: Env): Deliver {
  if (!env) {
    return (m) => bot.api.sendMessage(m.chatId, m.text, m.extra as never).then(() => true, () => false);
  }
  const outboxEnv = { ...env, DB: db } as Env;
  return (m) => notify(outboxEnv, bot, { userId: m.userId, chatId: m.chatId }, { kind: m.kind, key: m.key, text: m.text, extra: m.extra }).then(isDurable);
}

/** The account-wide (not per-user, not per-squad) jobs: owner alerts, the leaderboard cache,
 * and telemetry pruning. Run hourly by GlobalSchedulerDO (durable/globalScheduler.ts). Each
 * sub-job already catches its own errors — one failing must not skip the rest. */
export async function runGlobalJobs(db: D1Database, bot: Sender, env?: Env): Promise<void> {
  // Proactive owner alerts — error spikes / AI provider outages, deduped to once per hour each.
  await checkOwnerAlerts(db, bot).catch((e) => logSchedulerError(db, "owner_alerts", e));

  // Leaderboards cache — computed once per hourly pass so /api/boards serves a stored JSON
  // instead of re-scanning every competitor's logs on each Mini App open (D1 rows-read grows
  // with the competitor count; this caps it at one scan per hour).
  try {
    const boards = await computeBoards(db, "Europe/Kyiv");
    await setSetting(db, "boards_cache", JSON.stringify({ computedAt: new Date().toISOString(), boards }));
  } catch (e) {
    logSchedulerError(db, "boards_cache", e);
  }

  // Trainer clients stuck on an unassigned first-plan draft: remind the trainer after a day,
  // activate it after three (staleDrafts.ts).
  await sweepStaleDrafts(db, draftDeliver(db, bot, env), Date.now(),
    (lang, clientId, fallback) => (env ? appMarkup(env, t(lang, "nb_open_client"), "role", { client: clientId }) : undefined) ?? { inline_keyboard: [[{ text: t(lang, "cc_plan"), callback_data: fallback.replace("{id}", String(clientId)) }]] },
    (lang) => (env ? appMarkup(env, t(lang, "nb_open_today"), "today") : undefined))
    .catch((e) => logSchedulerError(db, "stale_drafts", e));

  // Weekly: alert the owner when a configured AI model id vanished from its provider's catalog
  // (aiModelWatch.ts). Needs the env for the API keys.
  if (env) {
    await weeklyModelCheck(env, (chatId, text) => bot.api.sendMessage(chatId, text, { parse_mode: "HTML" }))
      .catch((e) => logSchedulerError(db, "ai_model_check", e));
    // Muscles for exercise names the body map doesn't know yet (features/exercise/muscleLearning.ts).
    await learnUnknownExercises(env).catch((e) => logSchedulerError(db, "exercise_muscles", e));
  }

  // AI-error stats are no longer auto-pushed (the every-minute cron + minute<5 window sent the
  // same report ~5× → spam). They are now part of the on-demand owner report (buildOwnerReport).

  // Weekly telemetry pruning (90-day retention) — cheap no-op when already done this week.
  await runOncePer(db, { key: "last_log_prune", period: { windowMs: 7 * 86_400_000 } }, async () => {
    const cutoff = new Date(Date.now() - 90 * 86_400_000);
    await pruneOldLogs(db, cutoff.toISOString(), cutoff.toISOString().slice(0, 10));
    await pruneAiCache(db).catch(() => {});
    // Idempotency keys only ever need to survive their replay window (see
    // adapters/d1/v2Idempotency.ts) -- riding the same weekly pass rather than a dedicated one.
    await pruneIdempotencyKeys(db, cutoff.toISOString()).catch(() => {});
    // Sent/failed/blocked outbox rows — pending rows are excluded regardless of age (see
    // pruneNotificationOutbox), so this never deletes something still awaiting delivery.
    await pruneNotificationOutbox(db, cutoff.toISOString()).catch(() => {});
    // The Mini App feed keeps 60 days.
    await pruneInbox(db, new Date(Date.now() - 60 * 86_400_000).toISOString()).catch(() => {});
  });

  // Daily product-metrics rollup (roadmap item 4 / docs/slos.md §4) — once per day, for
  // YESTERDAY (the last day guaranteed complete; "today" is still accumulating and would give
  // dau/retention/etc. a moving-target value that changes every time the pass reruns).
  // 20h, not 24h: an exact 24h minimum gap can drift a run later each day until it eventually
  // skips a calendar day; a shorter buffer keeps it comfortably once-daily without that drift.
  await runOncePer(db, { key: "last_daily_metrics_rollup", period: { windowMs: 20 * 3_600_000 } }, () =>
    rollupDailyMetrics(db, isoDateMinus(new Date().toISOString().slice(0, 10), 1)));
}

export async function checkOwnerAlerts(db: D1Database, bot: Sender): Promise<void> {
  const ownerChatId = await getOwnerChatId(db);
  if (ownerChatId === undefined) return;
  const sinceIso = new Date(Date.now() - 3_600_000).toISOString();
  const [errs, usage, fallback] = await Promise.all([
    errorStatsSince(db, sinceIso).catch(() => [] as { kind: string; errorType: string; n: number }[]),
    aiUsageSince(db, sinceIso).catch(() => [] as { provider: string; kind: string; ok: boolean }[]),
    aiFallbackShareSince(db, sinceIso).catch(() => ({ attempts: 0, fallbacks: 0 })),
  ]);
  const state = await getAlertState(db).catch(() => ({}) as Record<string, string>);
  const now = Date.now();
  const fresh = (key: string, hours = 1) => {
    const last = state[key];
    return !last || now - Date.parse(last) > hours * 3_600_000;
  };
  const alerts: string[] = [];
  const errTotal = errs.reduce((a, e) => a + e.n, 0);
  if (errTotal >= 15 && fresh("errors")) {
    const top = errs.slice(0, 3).map((e) => `${e.kind}/${e.errorType}×${e.n}`).join(", ");
    alerts.push(`🚨 Error spike: ${errTotal} in 1h. Top: ${top}`);
    state.errors = new Date(now).toISOString();
  }
  if (usage.length >= 5) {
    const ok = usage.filter((u) => u.ok).length;
    if (ok === 0 && fresh("ai_down")) {
      alerts.push(`🚨 AI down: ${usage.length} calls in 1h, 0 succeeded — check provider keys.`);
      state.ai_down = new Date(now).toISOString();
    } else {
      const gem = usage.filter((u) => u.provider === "gemini");
      if (gem.length >= 5 && gem.every((u) => !u.ok) && fresh("gemini")) {
        alerts.push(`⚠️ Gemini failing/rate-limited (${gem.length} in 1h) — running on fallbacks.`);
        state.gemini = new Date(now).toISOString();
      }
    }
  }
  // Fallback share of provider attempts in the last hour (docs/slos.md, AI degradation): over 25%
  // strained, over 60% degraded. Each level is deduped for an hour on its own, so a strained hour
  // that turns degraded still reaches the owner.
  const level = aiFallbackLevel(fallback.attempts, fallback.fallbacks);
  if (level !== "healthy" && fresh(`ai_fallback_${level}`)) {
    const pct = Math.round((fallback.fallbacks / fallback.attempts) * 100);
    alerts.push(`${level === "degraded" ? "🚨" : "⚠️"} AI ${level}: fallback ${pct}% of ${fallback.attempts} provider attempts in 1h.`);
    state[`ai_fallback_${level}`] = new Date(now).toISOString();
  }
  if (alerts.length) {
    await setAlertState(db, state).catch(() => {});
    // Deliberately a DIRECT send, not the outbox: this is the alert channel itself, and routing it
    // through the delivery machinery it exists to monitor would hide an outbox failure behind it.
    await bot.api.sendMessage(ownerChatId, ["🛠 <b>Proactive alert</b>", ...alerts].join("\n"), { parse_mode: "HTML" }).catch(() => {});
  }
}

// Dead-man switch: the cron stamps a heartbeat every run; the fetch path (dashboard opens)
// checks its age and alerts the owner ONCE per hour if the cron has silently died — a dead
// cron otherwise only shows up as "reminders stopped" days later.
export async function checkCronHeartbeat(env: Env): Promise<void> {
  const db = env.DB;
  const hb = await getSetting(db, "cron_heartbeat").catch(() => null);
  if (!hb) return; // never stamped (fresh deploy) — nothing to compare against
  const age = Date.now() - Date.parse(hb);
  if (age < 10 * 60_000) return;
  const alerted = await getSetting(db, "cron_alerted").catch(() => null);
  if (alerted && Date.now() - Date.parse(alerted) < 60 * 60_000) return;
  const ownerChatId = await getOwnerChatId(db).catch(() => undefined);
  if (!ownerChatId) return;
  await setSetting(db, "cron_alerted", new Date().toISOString()).catch(() => {});
  await sendBestEffort(env, ownerChatId, `🚨 <b>Cron is not running</b> — last heartbeat ${Math.round(age / 60_000)} min ago. Reminders and digests are NOT being sent. Check the Worker's triggers/limits.`);
}
