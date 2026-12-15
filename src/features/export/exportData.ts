// The user's data export (GDPR-style): Markdown and JSON builders, shared by /export in the bot
// and the Mini App settings download.
import type { BodyLogDoc, Lang, PlanDoc, StrengthRecordDoc, UserDoc } from "../../types";
import { loadActivityWindow } from "../../adapters/d1/v2Analytics";
import { getActivePlan } from "../../adapters/d1/v2Plans";
import { listActiveInjuries, listProgressPhotos } from "../../adapters/d1/v2Tracking";
import { MAX_EXPORT_PHOTOS, MAX_LISTED_PHOTOS } from "./exportPhotos";
import { listAchievements } from "../../adapters/d1/v2Gamification";
import { getPolicyAcceptance } from "../../adapters/d1/v2Policy";
import { e1rm } from "../../domain/records";
import { formatRecordBest, formatSetEntry } from "../../domain/setFormat";
import { localParts } from "../../domain/localTime";
import { t } from "../../locales/i18n";
import { BODY_FIELDS, bodyFieldLabel, renderBodyDynamics, reportNutritionLine } from "../report/reportLines";
import { areaLabelKey } from "../../domain/injuryAreas";
import { badgeLabel } from "../gamification/boards";
import { weekdayName } from "../../render/telegramText";
import { num } from "../nutrition/verifyItems";

// `photosSent`: how many progress photos were delivered to the chat alongside this export. Absent
// for a download, which cannot carry them (the file then says so).
export interface ExportPhotoOpts { photosSent?: number }

// The date a strength PR was set: the most recent history entry that hit the stored best
// (by reps metric); falls back to the record's updatedAt for time/distance lifts.
function prDate(r: StrengthRecordDoc): string {
  if (r.metric === "reps") {
    const hit = r.history.filter((h) => h.weight === r.bestWeight && h.reps === r.bestReps);
    if (hit.length) return hit[hit.length - 1].date;
  }
  return r.updatedAt ? new Date(r.updatedAt).toISOString().slice(0, 10) : "—";
}

// One readable body-log line: weight + only the non-empty measurements, with units.
function bodyExportLine(lang: Lang, b: BodyLogDoc): string {
  const parts: string[] = [];
  if (b.weight) parts.push(`${b.weight} ${t(lang, "unit_kg")}`);
  const m = b.measurements ?? {};
  for (const f of BODY_FIELDS) {
    const v = m[f.key];
    if (typeof v === "number" && v > 0) parts.push(`${bodyFieldLabel(lang, f)} ${v} cm`);
  }
  return parts.join(" · ");
}

// The active plan's weekly split, one line per day, for the export's Markdown body. `null` (no
// active plan) is handled by the caller — this only formats a plan that exists.
function planExportLines(lang: Lang, plan: PlanDoc): string[] {
  const out: string[] = [];
  for (const day of [...plan.split].sort((a, b) => a.weekday - b.weekday)) {
    out.push(`### ${weekdayName(lang, day.weekday)} — ${day.muscleGroup}`);
    for (const ex of day.exercises) out.push(`- ${ex.name}: ${ex.sets} · ${ex.startWeight}`);
    out.push("");
  }
  return out;
}

// Build the full markdown export for a user — ctx-free so both the bot (/export) and the Mini
// App settings screen can produce it (the app pushes it as a document via the Bot API).
export async function buildExportMd(db: D1Database, user: UserDoc, opts: ExportPhotoOpts = {}): Promise<string | null> {
  const lang = user.lang;
  const uid = user._id;
  const [{ workouts, nutrition, body, strength, steps, water, checkins }, plan, injuries, badges, photos, policy] = await Promise.all([
    loadActivityWindow(db, uid, "0000-01-01"),
    getActivePlan(db, uid).catch(() => null),
    listActiveInjuries(db, uid).catch(() => []),
    listAchievements(db, uid).catch(() => []),
    listProgressPhotos(db, uid, MAX_LISTED_PHOTOS).catch(() => []),
    getPolicyAcceptance(db, uid).catch(() => null),
  ]);
  // A freshly onboarded user with a plan and nothing logged yet still has exportable data — the
  // plan itself. This used to bail to "nothing to export" the moment before their first log.
  if (!workouts.length && !nutrition.length && !body.length && !strength.length && !steps.length && !water.length && !checkins.length && !plan && !injuries.length && !badges.length && !photos.length) {
    return null;
  }
  const name = user.profile.name ?? `id ${uid}`;
  const today = localParts(user.profile.timezone).date;
  const out: string[] = [`# ${t(lang, "export_title", { name, date: today })}`, ""];

  // ---- Summary ----
  out.push(`## ${t(lang, "export_summary")}`, "");
  const done = workouts.filter((w) => w.completed).length;
  const skipped = workouts.length - done;
  out.push(`- ${t(lang, "report_label_workouts")}: ${done} ✅ · ${skipped} ⏭️`);
  out.push(`- ${t(lang, "report_label_nutrition")}: ${reportNutritionLine(lang, nutrition, user.nutrition?.calories ?? "—")}`);
  out.push(`- ${t(lang, "report_label_body")}: ${renderBodyDynamics(lang, body)}`);
  if (steps.length) out.push(`- ${t(lang, "report_label_steps")}: ${Math.round(steps.reduce((s, l) => s + l.steps, 0) / steps.length)} (avg, ${steps.length}d)`);
  if (water.length) out.push(`- ${t(lang, "menu_water")}: ${Math.round(water.reduce((s, l) => s + l.ml, 0) / water.length)} ml (avg, ${water.length}d)`);
  if (checkins.length) {
    const avg = (sel: (c: (typeof checkins)[number]) => number) => (checkins.reduce((s, c) => s + sel(c), 0) / checkins.length).toFixed(1);
    out.push(`- ${t(lang, "report_label_wellbeing")}: ${t(lang, "report_wellbeing_line", { n: checkins.length, energy: avg((c) => c.energy), sleep: avg((c) => c.sleep), stress: avg((c) => c.stress) })}`);
  }
  // The privacy-policy acceptance record (ADR-0019).
  out.push(`- ${policy?.version && policy.at ? t(lang, "export_policy_accepted", { version: policy.version, date: policy.at.slice(0, 10) }) : t(lang, "export_policy_none")}`);
  out.push("");

  // ---- Active plan ----
  if (plan) {
    out.push(`## ${t(lang, "export_plan")}`, "");
    out.push(...planExportLines(lang, plan));
  }

  // ---- Injuries (active only — resolved ones are history, not a current concern) ----
  if (injuries.length) {
    out.push(`## ${t(lang, "export_injuries")}`, "");
    for (const inj of injuries) out.push(`- ${t(lang, areaLabelKey(inj.area))} (${t(lang, inj.severity === "strong" ? "inj_sev_strong" : "inj_sev_mild")})`);
    out.push("");
  }

  // ---- Badges ----
  if (badges.length) {
    out.push(`## ${t(lang, "export_badges")}`, "");
    out.push(badges.map((c) => badgeLabel(lang, c)).join(", "), "");
  }

  // ---- Progress photos (the files go to the chat; see exportPhotos.ts) ----
  if (photos.length) {
    out.push(`## ${t(lang, "export_photos")}`, "");
    out.push(opts.photosSent === undefined
      ? t(lang, "export_photos_not_in_file", { total: photos.length })
      : t(lang, "export_photos_sent", { sent: opts.photosSent, total: photos.length, limit: MAX_EXPORT_PHOTOS }), "");
    for (const p of [...photos].reverse()) out.push(`- ${p.takenAt.slice(0, 10)}`);
    out.push("");
  }

  // ---- Personal records (dated) ----
  if (strength.length) {
    out.push(`## ${t(lang, "report_label_strength")} (${t(lang, "export_records")})`, "");
    for (const s of strength) {
      const e = s.metric === "reps" && s.bestWeight > 0 ? ` · e1RM ${Math.round(e1rm(s.bestWeight, s.bestReps))} ${t(lang, "unit_kg")}` : "";
      out.push(`- ${s.exercise} — ${formatRecordBest(s)}${e} · ${prDate(s)}`);
    }
    out.push("");
  }

  // ---- Daily log ----
  out.push(`## ${t(lang, "export_dailylog")}`, "");
  if (workouts.length) {
    out.push(`### ${t(lang, "report_label_workouts")}`, "");
    for (const w of workouts) {
      const detail = w.completed
        ? `${w.exercises.map((ex) => `${ex.name} ${ex.setsDone.map(formatSetEntry).join("/")}`).join("; ")}`
        : t(lang, "export_skipped");
      out.push(`- ${w.date} — ${detail}`);
    }
    out.push("");
  }
  if (nutrition.length) {
    out.push(`### ${t(lang, "report_label_nutrition")}`, "");
    for (const n of nutrition) {
      const tot = n.meals.reduce((a, m) => ({ k: a.k + num(m.kcal), p: a.p + num(m.protein), f: a.f + num(m.fats), c: a.c + num(m.carbs) }), { k: 0, p: 0, f: 0, c: 0 });
      out.push(`- ${n.date} — ${tot.k} ${t(lang, "unit_kcal")} · P${tot.p} F${tot.f} C${tot.c}`);
    }
    out.push("");
  }
  if (body.length) {
    out.push(`### ${t(lang, "report_label_body")}`, "");
    for (const b of body) out.push(`- ${b.date} — ${bodyExportLine(lang, b)}`);
    out.push("");
  }
  if (steps.length) {
    out.push(`### ${t(lang, "report_label_steps")}`, "");
    for (const l of steps) out.push(`- ${l.date} — ${l.steps}`);
    out.push("");
  }
  if (water.length) {
    out.push(`### ${t(lang, "menu_water")}`, "");
    for (const l of water) out.push(`- ${l.date} — ${l.ml} ml`);
    out.push("");
  }
  if (checkins.length) {
    out.push(`### ${t(lang, "report_label_wellbeing")}`, "");
    for (const c of checkins) out.push(`- ${c.date} — energy ${c.energy}/5 · sleep ${c.sleep}/5 · stress ${c.stress}/5`);
    out.push("");
  }

  return "﻿" + out.join("\n");
}

// Same underlying data as buildExportMd, serialized as portable JSON instead of prose — for a
// user who wants to move their history into a spreadsheet or another app rather than just read
// it. Offered alongside the Markdown export, not instead of it.
export async function buildExportJson(db: D1Database, user: UserDoc, opts: ExportPhotoOpts = {}): Promise<string | null> {
  const [snapshot, plan, injuries, achievements, photos, policy] = await Promise.all([
    loadActivityWindow(db, user._id, "0000-01-01"),
    getActivePlan(db, user._id).catch(() => null),
    listActiveInjuries(db, user._id).catch(() => []),
    listAchievements(db, user._id).catch(() => []),
    listProgressPhotos(db, user._id, MAX_LISTED_PHOTOS).catch(() => []),
    getPolicyAcceptance(db, user._id).catch(() => null),
  ]);
  const { workouts, nutrition, body, strength, steps, water, checkins } = snapshot;
  // Same reasoning as buildExportMd: a plan/injury/badge with no logged activity yet is still
  // exportable data, not "nothing to export."
  if (!workouts.length && !nutrition.length && !body.length && !strength.length && !steps.length && !water.length && !checkins.length && !plan && !injuries.length && !achievements.length && !photos.length) {
    return null;
  }
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      profile: { name: user.profile.name, timezone: user.profile.timezone, goal: user.profile.goal, level: user.profile.level },
      plan,
      injuries,
      achievements,
      // Dates only: object keys and Telegram file ids are internal handles, not the user's data.
      // The files themselves are sent to the chat; `progressPhotosSent` is how many arrived (null
      // when this export was a download, which carries no photos).
      progressPhotos: photos.map((p) => ({ id: p.id, takenAt: p.takenAt })),
      progressPhotosSent: opts.photosSent ?? null,
      // Which privacy-policy version this account accepted, and when (ADR-0019).
      privacyPolicy: { acceptedVersion: policy?.version ?? null, acceptedAt: policy?.at ?? null },
      ...snapshot,
    },
    null,
    2,
  );
}
