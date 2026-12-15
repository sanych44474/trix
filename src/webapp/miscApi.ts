// Long-tail Mini App APIs (roadmap P7): challenges (view/join), injury log (view/report), and
// the competitor leaderboards (read). Each reuses the same repos/domain as the bot; same initData
// auth. Routed at /api/challenges, /api/injuries, /api/boards.
import { fetchTelegramFile, telegramTry, telegramUpload } from "../adapters/telegram/rawApi";
import { trainerCanSee } from "../domain/clientCard";
import { bumpEvents } from "../adapters/d1/v2Analytics";
import { getSetting } from "../adapters/d1/v2Admin";
import { recordError } from "../adapters/d1/v2AiTelemetry";
import { workoutLogsSince } from "../adapters/d1/v2Workouts";
import {
  activeChallenges,
  awardAchievement,
  countCompletedChallenges,
  countCompletedSeasons,
  friendIds,
  joinChallenge,
  markChallengeDone,
} from "../adapters/d1/v2Gamification";
import { addProgressPhoto, addStoredProgressPhoto, createInjury, getProgressPhoto, listActiveInjuries, stepLogsSince, waterLogsSince } from "../adapters/d1/v2Tracking";
import { getUser, updateUser } from "../adapters/d1/v2Users";
import { nutritionLogsSince } from "../adapters/d1/v2Nutrition";
import { computeBoards, publicBoards } from "../features/gamification/boards";
import { CHALLENGES, challengeByCode, challengeCurrent, challengeStatus, challengeWindow, challengeWindowCounts, resolveWaterGoal, seasonalChallenge, seasonMilestones } from "../domain/challenges";
import { challengeTitleText } from "../render/telegramText";
import { checkAfterDate } from "../domain/injury";
import { localParts } from "../domain/localTime";
import { challengeMilestones, rankOf } from "../domain/records";
import { runIdempotent } from "../adapters/d1/v2Idempotency";
import { escapeHtml, t } from "../locales/i18n";
import { appMarkup } from "../notify/appKeyboard";
import { MAX_PHOTO_BYTES, hasTelegramChat, sniffImage } from "../domain/delivery";
import { miniAppUser } from "./auth";
import { cachePhoto, deleteStoredPhotos, getCachedPhoto, getStoredPhoto, storePhoto } from "../adapters/r2/photoStorage";
import { logError, logInfo } from "../log";
import { MULTIPART_OVERHEAD_BYTES, object, oneOf, readJsonBody, readMultipartBody, str, validateBody } from "./validate";
import type { Env, UserDoc } from "../types";
import { typedFailure } from "./failure";

type TKey = Parameters<typeof t>[1];

const AREA_KEY: Record<string, string> = {
  shoulder: "inj_area_shoulder", elbow: "inj_area_elbow", wrist: "inj_area_wrist",
  lower_back: "inj_area_lower_back", knee: "inj_area_knee", hip: "inj_area_hip", ankle: "inj_area_ankle", neck: "inj_area_neck",
};
const SEVERITIES = ["mild", "strong"];

// Window counts a challenge's metric reads from (aggregation shared with the bot via domain).
async function windowData(env: Env, user: UserDoc, start: string, end: string) {
  const [wl, nl, sl, water] = await Promise.all([
    workoutLogsSince(env.DB, user._id, start),
    nutritionLogsSince(env.DB, user._id, start),
    stepLogsSince(env.DB, user._id, start),
    waterLogsSince(env.DB, user._id, start),
  ]);
  return challengeWindowCounts({ workouts: wl, nutrition: nl, steps: sl, water }, start, end, resolveWaterGoal(user.profile));
}

export async function handleChallengesApi(req: Request, url: URL, env: Env): Promise<Response> {
  const user = await miniAppUser(req, url, env);
  if (!user) return typedFailure(401, "unauthorized", "unauthorized");
  const lang = user.lang;
  const { date } = localParts(user.profile.timezone);

  if (req.method === "GET") {
    const active = await activeChallenges(env.DB, user._id, date).catch(() => []);
    const joinedCodes = new Set(active.map((c) => c.code));
    const activeOut = [];
    let completedNow = 0;
    let seasonWon = false;
    for (const ch of active) {
      const tpl = challengeByCode(ch.code);
      if (!tpl) continue;
      const st = challengeStatus(tpl, challengeCurrent(tpl, await windowData(env, user, ch.startDate, ch.endDate)));
      const daysLeft = Math.max(0, Math.round((Date.parse(ch.endDate) - Date.parse(date)) / 86_400_000));
      activeOut.push({ code: ch.code, emoji: tpl.emoji, title: challengeTitleText(lang, tpl), current: st.current, target: st.target, pct: st.pct, done: st.done, daysLeft });
      // Same completion bookkeeping the bot's /challenges already does — previously missing here
      // entirely, so a Mini-App-only user's completed challenge never got its completedAt set
      // (and never counted toward countCompletedChallenges/badges) unless they also opened the
      // bot command at least once.
      if (st.done) { await markChallengeDone(env.DB, ch.id); completedNow++; if (tpl.season) seasonWon = true; }
    }
    if (completedNow) {
      const won = await countCompletedChallenges(env.DB, user._id).catch(() => 0);
      for (const code of challengeMilestones(won)) await awardAchievement(env.DB, user._id, code).catch(() => {});
      if (seasonWon) {
        const seasons = await countCompletedSeasons(env.DB, user._id).catch(() => 0);
        for (const code of seasonMilestones(seasons)) await awardAchievement(env.DB, user._id, code).catch(() => {});
      }
    }
    // This month's seasonal challenge leads the list.
    const available = [seasonalChallenge(date), ...CHALLENGES].filter((c) => !joinedCodes.has(c.code)).map((c) => ({ code: c.code, emoji: c.emoji, title: challengeTitleText(lang, c), target: c.target, windowDays: c.windowDays }));
    const won = await countCompletedChallenges(env.DB, user._id).catch(() => 0);
    return Response.json({ active: activeOut, available, won }, { headers: { "cache-control": "no-store" } });
  }
  if (req.method !== "POST") return typedFailure(405, "validation_error", "method not allowed");
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const v = validateBody(parsed.body, object({ code: str({ max: 60 }) }));
  if (!v.ok) return v.response;
  const tpl = challengeByCode(v.value.code);
  if (!tpl) return typedFailure(400, "validation_error", "bad request");
  const active = await activeChallenges(env.DB, user._id, date).catch(() => []);
  if (active.some((c) => c.code === tpl.code)) return Response.json({ ok: true }); // already joined
  const win = challengeWindow(tpl, date); // a seasonal one runs over its calendar month
  if (win.end < date) return typedFailure(400, "validation_error", "bad request");
  await joinChallenge(env.DB, user._id, tpl.code, win.start, win.end);
  return Response.json({ ok: true });
}

export async function handleInjuriesApi(req: Request, url: URL, env: Env): Promise<Response> {
  const user = await miniAppUser(req, url, env);
  if (!user) return typedFailure(401, "unauthorized", "unauthorized");
  const lang = user.lang;

  if (req.method === "GET") {
    const active = await listActiveInjuries(env.DB, user._id).catch(() => []);
    return Response.json(
      {
        injuries: active.map((inj) => {
          const last = inj.checkinsHistory[inj.checkinsHistory.length - 1];
          return { area: t(lang, (AREA_KEY[inj.area] ?? "inj_area_shoulder") as TKey), severity: t(lang, `inj_sev_${inj.severity}` as TKey), since: inj.reportedAt.slice(0, 10), lastScore: last ? last.score : null };
        }),
        areas: Object.keys(AREA_KEY).map((a) => ({ value: a, label: t(lang, AREA_KEY[a] as TKey) })),
        severities: SEVERITIES.map((s) => ({ value: s, label: t(lang, `inj_sev_${s}` as TKey) })),
      },
      { headers: { "cache-control": "no-store" } },
    );
  }
  if (req.method !== "POST") return typedFailure(405, "validation_error", "method not allowed");
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const v = validateBody(parsed.body, object({ area: oneOf(Object.keys(AREA_KEY) as [string, ...string[]]), severity: oneOf(SEVERITIES as [string, ...string[]]) }));
  if (!v.ok) return v.response;
  const { area, severity } = v.value;
  // A lost-response retry must not log the same injury twice.
  const inj = await runIdempotent(env.DB, user._id, req.headers.get("idempotency-key"), async () => {
    const { date } = localParts(user.profile.timezone);
    await createInjury(env.DB, { userId: user._id, area, severity, checkAfter: checkAfterDate(date, severity as "mild" | "strong"), swaps: [] });
    return { status: 200, body: { ok: true } };
  });
  return Response.json(inj.body, { status: inj.status });
}

// Webview JS errors die silently inside Telegram otherwise — the app posts them here (deduped
// and capped client-side). They land in error_logs, so the owner's error-spike alert covers
// the Mini App too.
export async function handleClientErrorApi(req: Request, url: URL, env: Env): Promise<Response> {
  if (req.method !== "POST") return typedFailure(405, "validation_error", "method not allowed");
  const user = await miniAppUser(req, url, env);
  if (!user) return typedFailure(401, "unauthorized", "unauthorized");
  // Deliberately not run through the shared schema validator beyond the size cap: this endpoint's
  // whole job is reporting that something already went wrong client-side, so it stays maximally
  // tolerant of odd/partial metadata (source/line) rather than risk rejecting the very report a
  // broken client is trying to send.
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body as { message?: unknown; source?: unknown; line?: unknown; surface?: unknown };
  const message = typeof body.message === "string" ? body.message.trim().slice(0, 160) : "";
  if (!message) return typedFailure(400, "validation_error", "bad request");
  const where = typeof body.source === "string" && body.source ? ` @ ${body.source.slice(-40)}:${Number(body.line) || 0}` : "";
  await recordError(env.DB, { userId: user._id, kind: body.surface === "native" ? "native" : "webapp", errorType: body.surface === "native" ? "client_native" : "client_js", message: `${message}${where}` }).catch(() => {});
  return Response.json({ ok: true });
}

// Feature-usage counters from the Mini App (the bot's own buttons are counted in router.ts):
// which new features people actually use. Names are an allowlisted app_* shape, at most 10 per
// call, one bump each into v2_analytics_events — the owner console's "Events" tab lists them.
export const APP_EVENT_RE = /^app_[a-z0-9_]{2,40}$/;
export async function handleAppEventApi(req: Request, url: URL, env: Env): Promise<Response> {
  if (req.method !== "POST") return typedFailure(405, "validation_error", "method not allowed");
  const user = await miniAppUser(req, url, env);
  if (!user) return typedFailure(401, "unauthorized", "unauthorized");
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const raw = (parsed.body as { events?: unknown }).events;
  const events = (Array.isArray(raw) ? raw : []).filter((e): e is string => typeof e === "string" && APP_EVENT_RE.test(e)).slice(0, 10);
  if (!events.length) return typedFailure(400, "validation_error", "bad request");
  const { date } = localParts(user.profile.timezone);
  await bumpEvents(env.DB, user._id, events, date).catch(() => {});
  return Response.json({ ok: true, counted: events.length });
}

// Progress-photo upload (the Progress tab and the native app post a file here). With the R2 bucket
// bound, the upload is stored there as the primary copy: it works for accounts with no Telegram chat
// (email / Google sign-in) and no longer depends on a Telegram file_id that can go stale. Without
// the bucket, the old path remains for Telegram accounts: post the photo to the person's own chat
// and keep the file_id Telegram hands back.
async function handlePhotoUpload(req: Request, env: Env, user: UserDoc): Promise<Response> {
  const parsed = await readMultipartBody(req, MAX_PHOTO_BYTES + MULTIPART_OVERHEAD_BYTES);
  if (!parsed.ok) return parsed.response;
  const form = parsed.form;
  const file = form?.get("photo");
  if (!(file instanceof Blob)) return typedFailure(400, "validation_error", "bad request");
  if (file.size > MAX_PHOTO_BYTES) return typedFailure(413, "validation_error", "too_large");
  const bytes = await file.arrayBuffer();
  const type = sniffImage(new Uint8Array(bytes));
  if (!type) return typedFailure(415, "validation_error", "unsupported_media_type");

  let telegramFileId: string | null = null;
  if (env.R2_PHOTOS) {
    let key: string;
    try { key = await storePhoto(env, user._id, bytes, type); }
    catch (err) { logError("photo_store", err); return typedFailure(502, "dependency_unavailable", "dependency_unavailable"); }
    try { await addStoredProgressPhoto(env.DB, user._id, key); }
    catch (err) { await deleteStoredPhotos(env, [key]).catch(() => {}); throw err; }
  } else if (hasTelegramChat(user)) {
    const tgForm = new FormData();
    tgForm.append("chat_id", String(user.chatId));
    tgForm.append("photo", new Blob([bytes], { type }), "progress.jpg");
    const sent = await telegramUpload<{ photo?: Array<{ file_id: string }> }>(env, "sendPhoto", tgForm);
    const photos = sent?.photo;
    telegramFileId = photos?.[photos.length - 1]?.file_id ?? null;
    if (!telegramFileId) return typedFailure(502, "dependency_unavailable", "dependency_unavailable");
    await addProgressPhoto(env.DB, user._id, telegramFileId);
  } else {
    return typedFailure(503, "dependency_unavailable", "storage_unavailable");
  }
  logInfo("photo_uploaded", { source: "webapp" });
  // A trainer asked for a progress photo (photoReviewFor): the next upload goes to them too, with
  // a button to the client's card, the same as the chat flow did. Only while that trainer is still
  // this client's trainer and the client shares body data with them (the consent that gates the
  // trainer seeing progress photos at all); otherwise the stale request is just dropped.
  const trainerId = user.session.photoReviewFor;
  if (trainerId) {
    await updateUser(env.DB, user._id, { session: { ...user.session, photoReviewFor: undefined } }).catch(() => {});
    const stillTheirs = user.role === "client" && user.trainerId === trainerId && trainerCanSee(user.profile, "body");
    const trainer = stillTheirs ? await getUser(env.DB, trainerId).catch(() => null) : null;
    if (trainer && hasTelegramChat(trainer)) {
      const who = escapeHtml(user.profile.name ?? `id ${user._id}`);
      const markup = appMarkup(env, t(trainer.lang, "nb_open_client"), "role", { client: user._id });
      const caption = t(trainer.lang, "photo_review_from", { name: who });
      if (telegramFileId) {
        await telegramTry(env, "sendPhoto", { chat_id: trainer.chatId, photo: telegramFileId, caption, parse_mode: "HTML", ...(markup ? { reply_markup: markup } : {}) });
      } else {
        const toTrainer = new FormData();
        toTrainer.append("chat_id", String(trainer.chatId));
        toTrainer.append("photo", new Blob([bytes], { type }), "progress.jpg");
        toTrainer.append("caption", caption);
        toTrainer.append("parse_mode", "HTML");
        if (markup) toTrainer.append("reply_markup", JSON.stringify(markup));
        await telegramUpload(env, "sendPhoto", toTrainer);
      }
      return Response.json({ ok: true, sentToTrainer: true });
    }
  }
  return Response.json({ ok: true });
}

// Progress-photo proxy: streams Telegram file bytes so the Mini App can <img> them without
// ever seeing the bot token. Owner or their trainer only. Auth rides in the `tma` query param
// (img tags can't send headers); the response is private-cacheable for a day.
export async function handlePhotoApi(req: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const user = await miniAppUser(req, url, env);
  if (!user) return new Response("unauthorized", { status: 401 });
  if (req.method === "POST") return handlePhotoUpload(req, env, user);
  const id = Number(url.searchParams.get("id"));
  if (!Number.isFinite(id) || id <= 0) return new Response("bad request", { status: 400 });
  const photo = await getProgressPhoto(env.DB, id).catch(() => null);
  if (!photo) return new Response("not found", { status: 404 });
  if (photo.userId !== user._id) {
    // A trainer may view their own client's photos, and only when the client shares body data
    // (shareWithTrainer.body); anyone else gets an opaque 404.
    const owner = await getUser(env.DB, photo.userId).catch(() => null);
    if (!(user.role === "trainer" && owner?.trainerId === user._id && owner && trainerCanSee(owner.profile, "body"))) return new Response("not found", { status: 404 });
  }
  // Uploaded straight to R2: that object is the photo.
  if (photo.objectKey) {
    const stored = await getStoredPhoto(env, photo.objectKey);
    if (!stored) return new Response("gone", { status: 410 });
    return new Response(stored.body, { headers: { "content-type": stored.contentType, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } });
  }
  if (!photo.fileId) return new Response("gone", { status: 410 });
  // Read-through cache: once R2_PHOTOS exists, most views never touch Telegram at all. Until
  // then getCachedPhoto is always a no-op and this falls straight through, same as before.
  const cached = await getCachedPhoto(env, id);
  if (cached) {
    return new Response(cached.body, {
      headers: { "content-type": cached.contentType, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" },
    });
  }
  logInfo("telegram_photo_fallback", {}); // R2 miss or R2_PHOTOS unconfigured -- either way, falling through to Telegram
  const fileInfo = await telegramTry<{ file_path?: string }>(env, "getFile", { file_id: photo.fileId });
  const path = fileInfo?.file_path;
  if (!path) return new Response("gone", { status: 410 });
  const bytes = await fetchTelegramFile(env, path);
  if (!bytes.ok || !bytes.body) return new Response("gone", { status: 410 });
  // Tee the stream: one branch streams to the client now, the other fills the cache in the
  // background (ctx.waitUntil, off the response's critical path) so the NEXT view of this same
  // photo skips Telegram entirely once a bucket exists.
  const [toClient, toCache] = bytes.body.tee();
  ctx.waitUntil(new Response(toCache).arrayBuffer().then((buf) => cachePhoto(env, id, buf, "image/jpeg")).catch(() => {}));
  return new Response(toClient, {
    headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" },
  });
}

export async function handleBoardsApi(req: Request, url: URL, env: Env): Promise<Response> {
  const user = await miniAppUser(req, url, env);
  if (!user) return typedFailure(401, "unauthorized", "unauthorized");
  if (!user.competeOptIn) return Response.json({ optedIn: false }, { headers: { "cache-control": "no-store" } });
  // Hourly cron-built cache (scheduler writes "boards_cache"); live compute is the fallback for
  // a cold/stale cache so the screen never breaks if the cron lags.
  let boards: Awaited<ReturnType<typeof computeBoards>> | null = null;
  const cached = await getSetting(env.DB, "boards_cache").catch(() => null);
  if (cached) {
    try {
      const c = JSON.parse(cached) as { computedAt: string; boards: Awaited<ReturnType<typeof computeBoards>> };
      // A blob from before the under-16 rule has no `hidden` list: treat it as stale (ADR-0019).
      if (Date.parse(c.computedAt) > Date.now() - 2 * 3_600_000 && Array.isArray(c.boards.hidden)) boards = c.boards;
    } catch { /* fall through to live compute */ }
  }
  if (!boards) boards = await computeBoards(env.DB, user.profile.timezone);
  // A cached blob written by an older deploy (before streak/recentPrs existed) won't have these
  // keys — fall back to empty rather than crash on `undefined.slice(...)` until the next hourly
  // scheduler refresh replaces it.
  boards.streak ??= [];
  boards.recentPrs ??= [];
  type BE = { userId: number; name: string; value: number; detail?: string };
  // Full top-5 (names already alias/anonymity-resolved by computeBoards) + the viewer's own rank.
  const one = (b: BE[]) => ({
    rank: rankOf(b as never, user._id),
    total: b.length,
    top: b.slice(0, 5).map((e, i) => ({ pos: i + 1, name: e.name, value: e.value, detail: e.detail ?? "", me: e.userId === user._id })),
  });
  // Friends board: the same rankings scoped to the referral circle (+ the viewer). Opted-in
  // friends only — leaderboards require compete opt-in.
  const friends = await friendIds(env.DB, user._id).catch(() => [] as number[]);
  const circle = new Set([user._id, ...friends]);
  const scope = (b: BE[]) => b.filter((e) => circle.has(e.userId));
  const friendsBlock = friends.length
    ? {
        count: friends.length,
        consistency: one(scope(boards.consistency)),
        improved: one(scope(boards.improved)),
        relative: one(scope(boards.relative)),
        total: one(scope(boards.total)),
        streak: one(scope(boards.streak)),
        recentPrs: one(scope(boards.recentPrs)),
      }
    : { count: 0 };
  // The global boards leave out under-16s (ADR-0019); the friends block above keeps them.
  const pub = publicBoards(boards);
  return Response.json(
    {
      optedIn: true,
      consistency: one(pub.consistency),
      improved: one(pub.improved),
      relative: one(pub.relative),
      total: one(pub.total),
      streak: one(pub.streak),
      recentPrs: one(pub.recentPrs),
      friends: friendsBlock,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
