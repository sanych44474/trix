// Settings consolidation for the Mini App: everything from the bot's ⚙️ Settings that wasn't in
// /api/profile yet — reminder toggles, vacation mode, language, cycle tracking, leaderboard
// opt-in + alias, feedback, data export (pushed as a document to the chat), leave-trainer and
// account deletion. One endpoint, action-based POSTs; GET returns the whole current state.
import { sanitizeProgression, withCap } from "../domain/progressionPrefs";
import { pingOther } from "../notify/notify";
import { appMarkup } from "../notify/appKeyboard";
import { buildExportJson, buildExportMd } from "../features/export/exportData";
import { deliverExportPhotos } from "../features/export/exportPhotos";
import { resolveWaitlistNudge } from "../features/trainer/trainer";
import { deleteUserData } from "../adapters/d1/v2Account";
import { getOwnerChatId } from "../adapters/d1/v2Admin";
import { insertFeedback } from "../adapters/d1/v2Feedback";
import { feedbackReplyMarkup } from "../features/feedback/replyFeedback";
import { triageFeedbackCategory } from "../features/feedback/triageFeedback";
import { unlinkClient } from "../adapters/d1/v2Trainer";
import { clearVacation, getUser, setVacation, updateUser, patchReminders } from "../adapters/d1/v2Users";
import { runIdempotent } from "../adapters/d1/v2Idempotency";
import { localParts } from "../domain/localTime";
import { REMINDER_KEYS } from "../domain/reminderTypes";
import { escapeHtml, t } from "../locales/i18n";
import { miniAppUser } from "./auth";
import { readJsonBody } from "./validate";
import type { Env, Lang, UserDoc } from "../types";
import { hasTelegramChat } from "../domain/delivery";
import { apiFailure } from "./apiError";

import { sendBestEffort as tgSend, telegramUpload } from "../adapters/telegram/rawApi";
import { typedFailure } from "./failure";
type TKey = Parameters<typeof t>[1];


// Push the markdown export as a document (multipart) — the app can't download files (CSP), so
// delivery goes to the user's Telegram chat, same as /export in the bot.
async function tgSendDocument(env: Env, chatId: number, filename: string, content: string, caption: string, mime = "text/markdown"): Promise<boolean> {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", caption);
  form.append("document", new Blob([new TextEncoder().encode(content)], { type: mime }), filename);
  return (await telegramUpload(env, "sendDocument", form)) !== null;
}

function state(user: UserDoc, lang: Lang) {
  const off = new Set(user.profile.remindersOff ?? []);
  return {
    onboarded: user.onboarded,
    reminders: REMINDER_KEYS.map(([key, label]) => ({ key, label: t(lang, label as TKey), on: !off.has(key) })),
    vacationUntil: user.vacationUntil && user.vacationUntil > new Date() ? user.vacationUntil.toISOString().slice(0, 10) : null,
    lang: user.lang,
    role: user.role,
    cycle: user.profile.sex === "female"
      ? { on: !!user.profile.cycleTracking, lastStart: user.profile.lastPeriodStart ?? null, len: user.profile.cycleLengthDays ?? 28 }
      : null,
    compete: { on: !!user.competeOptIn, alias: user.alias ?? "" },
    progression: {
      auto: user.profile.progression?.auto !== false,
      caps: Object.entries(user.profile.progression?.caps ?? {}).map(([exercise, kg]) => ({ exercise, kg })).sort((a, b) => a.exercise.localeCompare(b.exercise)),
    },
  };
}

// The data export is a right, not a convenience: an account with no Telegram chat (email / Google
// sign-in) gets the file in the response, and so does a client that asks for it (the native app).
// Inside Telegram the Mini App can't save a file, so the chat delivery stays the default there.
function wantsDownload(user: UserDoc, body: Record<string, unknown>): boolean {
  return body.delivery === "download" || !hasTelegramChat(user);
}
function download(filename: string, contentType: string, content: string): Response {
  return new Response(content, {
    headers: { "content-type": contentType, "content-disposition": `attachment; filename="${filename}"`, "cache-control": "no-store" },
  });
}

export async function handleSettingsApi(req: Request, url: URL, env: Env): Promise<Response> {
  const user = await miniAppUser(req, url, env);
  if (!user) return typedFailure(401, "unauthorized", "unauthorized");
  const lang = user.lang;

  if (req.method === "GET") {
    return Response.json(state(user, lang), { headers: { "cache-control": "no-store" } });
  }
  if (req.method !== "POST") return typedFailure(405, "validation_error", "method not allowed");

  // Each action below already validates its own fields; readJsonBody adds the size cap and
  // uniform malformed-JSON handling this endpoint was missing.
  const parsedSettings = await readJsonBody(req);
  if (!parsedSettings.ok) return parsedSettings.response;
  const body = parsedSettings.body as Record<string, unknown>;
  const action = String(body.action);

  try {
    if (action === "remToggle") {
      const key = String(body.key);
      if (!REMINDER_KEYS.some(([k]) => k === key)) return typedFailure(400, "validation_error", "bad request");
      const off = new Set(user.profile.remindersOff ?? []);
      if (off.has(key)) off.delete(key);
      else off.add(key);
      const profile = { ...user.profile, remindersOff: [...off] };
      await updateUser(env.DB, user._id, { profile });
      user.profile = profile;
    } else if (action === "vacation") {
      if (body.off === true) {
        await clearVacation(env.DB, user._id);
        user.vacationUntil = undefined;
        // The streak freeze ends today too. It kept the original end date, so cancelling a
        // 90-day vacation on day one still protected the streak through 12 empty weeks.
        const frozen = user.reminders?.lastVacation;
        const { date: today } = localParts(user.profile.timezone);
        if (frozen && frozen.until > today) {
          const lastVacation = { ...frozen, until: today };
          await patchReminders(env.DB, user._id, { lastVacation });
          user.reminders = { ...user.reminders, lastVacation };
        }
      } else {
        const days = Number(body.days);
        if (!Number.isInteger(days) || days < 1 || days > 90) return typedFailure(400, "validation_error", "bad request");
        const until = new Date(Date.now() + days * 86_400_000);
        await setVacation(env.DB, user._id, until.toISOString());
        // Freeze the streak for the window (same bookkeeping as the bot's vacation flow).
        const { date } = localParts(user.profile.timezone);
        const lastVacation = { from: date, until: until.toISOString().slice(0, 10) };
        await patchReminders(env.DB, user._id, { lastVacation });
        user.vacationUntil = until;
        user.reminders = { ...user.reminders, lastVacation };
      }
    } else if (action === "lang") {
      const next = body.lang === "en" ? "en" : body.lang === "uk" ? "uk" : null;
      if (!next) return typedFailure(400, "validation_error", "bad request");
      await updateUser(env.DB, user._id, { lang: next });
      user.lang = next;
    } else if (action === "cycle") {
      if (user.profile.sex !== "female") return typedFailure(400, "validation_error", "bad request");
      const profile = { ...user.profile };
      if (typeof body.on === "boolean") profile.cycleTracking = body.on;
      if (typeof body.lastStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.lastStart)) {
        const { date } = localParts(user.profile.timezone);
        if (body.lastStart <= date) profile.lastPeriodStart = body.lastStart;
      }
      if (typeof body.len === "number" && body.len >= 20 && body.len <= 45) profile.cycleLengthDays = Math.round(body.len);
      await updateUser(env.DB, user._id, { profile });
      user.profile = profile;
    } else if (action === "progression") {
      // The athlete's limits on automatic progression (domain/progressionPrefs.ts): an off switch,
      // and a per-exercise ceiling (capKg; null clears it).
      let prefs = sanitizeProgression(user.profile.progression);
      if (typeof body.auto === "boolean") prefs = { ...prefs, ...(body.auto ? {} : { auto: false }) };
      if (body.auto === true) delete prefs.auto;
      if (typeof body.exercise === "string" && "capKg" in body) {
        const kg = body.capKg === null ? null : Number(body.capKg);
        const next = withCap(prefs, body.exercise.slice(0, 80), kg);
        if (!next) return typedFailure(400, "validation_error", "bad request");
        prefs = next;
      } else if (typeof body.auto !== "boolean") {
        return typedFailure(400, "validation_error", "bad request");
      }
      const profile = { ...user.profile, progression: Object.keys(prefs).length ? prefs : undefined };
      await updateUser(env.DB, user._id, { profile });
      user.profile = profile;
    } else if (action === "compete") {
      const patch: { competeOptIn?: boolean; alias?: string } = {};
      if (typeof body.on === "boolean") patch.competeOptIn = body.on;
      if (typeof body.alias === "string") patch.alias = body.alias.trim().slice(0, 30);
      await updateUser(env.DB, user._id, patch);
      if (patch.competeOptIn !== undefined) user.competeOptIn = patch.competeOptIn;
      if (patch.alias !== undefined) user.alias = patch.alias;
    } else if (action === "feedback") {
      const text = String(body.text ?? "").trim().slice(0, 1500);
      if (text.length < 2) return typedFailure(400, "validation_error", "bad request");
      // A lost-response retry must not double-insert the feedback row or double-ping the owner.
      const fb = await runIdempotent(env.DB, user._id, req.headers.get("idempotency-key"), async () => {
        const { date } = localParts(user.profile.timezone);
        const feedbackId = await insertFeedback(env.DB, { userId: user._id, username: user.username, text, date });
        const ownerChatId = await getOwnerChatId(env.DB).catch(() => null);
        if (ownerChatId) {
          const who = user.username ? `@${user.username}` : `id ${user._id}`;
          await tgSend(env, ownerChatId, `✍️ <b>Feedback</b> from ${escapeHtml(who)}:\n${escapeHtml(text)}`, feedbackReplyMarkup(feedbackId));
        }
        if (feedbackId) await triageFeedbackCategory(env, feedbackId, text);
        return { status: 200, body: { ok: true, state: state(user, user.lang) } };
      });
      return Response.json(fb.body, { status: fb.status });
    } else if (action === "export") {
      // In chat delivery the photos go first (they are the user's own, to their own chat), so the
      // file can say how many arrived. A download carries no photos.
      const toChat = !wantsDownload(user, body);
      const photosSent = toChat ? await deliverExportPhotos(env, user) : undefined;
      const md = await buildExportMd(env.DB, user, { photosSent });
      if (!md) return Response.json({ ok: false, reason: "empty" });
      if (!toChat) return download("hack-limits-export.md", "text/markdown; charset=utf-8", md);
      const ok = await tgSendDocument(env, user.chatId, "trix-export.md", md, t(lang, "export_caption"));
      return Response.json({ ok });
    } else if (action === "export_json") {
      const toChat = !wantsDownload(user, body);
      const photosSent = toChat ? await deliverExportPhotos(env, user) : undefined;
      const json = await buildExportJson(env.DB, user, { photosSent });
      if (!json) return Response.json({ ok: false, reason: "empty" });
      if (!toChat) return download("hack-limits-export.json", "application/json; charset=utf-8", json);
      const ok = await tgSendDocument(env, user.chatId, "trix-export.json", json, t(lang, "export_json_caption"), "application/json");
      return Response.json({ ok });
    } else if (action === "leaveTrainer") {
      if (user.role !== "client") return typedFailure(400, "validation_error", "bad request");
      const formerTrainerId = user.trainerId;
      await unlinkClient(env.DB, user._id);
      user.role = "solo";
      user.trainerId = undefined;
      if (formerTrainerId) {
        const trainer = await getUser(env.DB, formerTrainerId).catch(() => null);
        if (trainer) {
          const who = user.profile.name ?? `id ${user._id}`;
          await pingOther(env, trainer.chatId, t(trainer.lang, "client_left_trainer", { name: who }));
        }
        // A roster spot just freed up — same waitlist nudge the chat leave-trainer flow sends,
        // so leaving via the Mini App doesn't silently skip it.
        const nudge = await resolveWaitlistNudge(env.DB, formerTrainerId).catch(() => null);
        if (nudge) {
          await pingOther(env, nudge.chatId, nudge.text, appMarkup(env, t(nudge.lang, "nb_open_requests"), "role") ?? { inline_keyboard: [[{ text: t(nudge.lang, "menu_requests"), callback_data: "menu:requests" }]] });
        }
      }
    } else if (action === "deleteAccount") {
      // Hard delete, same as the bot's /deleteme after confirm. The app MUST confirm first.
      if (body.confirm !== true) return typedFailure(400, "validation_error", "bad request");
      await deleteUserData(env, user._id);
      return Response.json({ ok: true, deleted: true });
    } else {
      return typedFailure(400, "validation_error", "bad request");
    }
    return Response.json({ ok: true, state: state(user, user.lang) });
  } catch (err) {
    return apiFailure(env, "api_settings", err, { userId: user._id, action });
  }
}
