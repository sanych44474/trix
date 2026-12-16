// Trainer use cases shared by the bot and the Mini App: the waitlist nudge and the trainer report
// data the app reads. The chat side of pairing (the /start tr_ and trp_ deep links, the owner's
// approve/reject buttons) is bot/trainerPairing.ts.

import type { Lang, UserDoc } from "../../types";
import { eventCountsByUser } from "../../adapters/d1/v2Analytics";
import { planStatusByUser } from "../../adapters/d1/v2Plans";
import { countClientsOf, getTrainer, listClients, pendingRequestsForTrainer } from "../../adapters/d1/v2Trainer";
import { getUser } from "../../adapters/d1/v2Users";
import { isoDateMinus } from "../gamification/boards";
import { interviewProgress } from "../owner/ownerRows";
import { localParts } from "../../domain/localTime";
import { t } from "../../locales/i18n";

interface WaitlistNudge {
  userId: number;
  chatId: number;
  lang: Lang;
  text: string;
  /** One nudge per freed-up roster size: the same slot state is not announced twice. */
  key: string;
}

/** When a trainer's roster spot frees (client left / limit raised): the nudge toward their
 * waitlist if they're now under capacity and have pending requests, or null if there's nothing
 * to send. Ctx-free and DB-only so both the chat leave-trainer flow and the Mini App's leave-
 * trainer action can trigger the identical notification instead of one of them silently
 * skipping it. */
export async function resolveWaitlistNudge(db: D1Database, trainerId: number): Promise<WaitlistNudge | null> {
  const [tr, trainerUser, n, pending] = await Promise.all([
    getTrainer(db, trainerId),
    getUser(db, trainerId),
    countClientsOf(db, trainerId),
    pendingRequestsForTrainer(db, trainerId),
  ]);
  if (!tr || !trainerUser || !pending.length) return null;
  if (tr.maxClients !== undefined && n >= tr.maxClients) return null; // still full
  return {
    userId: trainerId,
    chatId: trainerUser.chatId,
    lang: trainerUser.lang,
    text: t(trainerUser.lang, "waitlist_slot_free", { n: pending.length }),
    key: `waitlist_slot:${trainerId}:${n}`,
  };
}

// On-demand trainer report — the owner's /users table scoped to this trainer's clients
// (same columns minus trainer/ban), plus one-tap "finish the interview" nudges below.
interface TrainerReportRow {
  u: UserDoc;
  ev: { workouts: number; checkins: number; nutrition: number; steps: number };
  ps?: { active: boolean; draft: boolean };
  prog: { filled: number; total: number };
}

export interface TrainerReport {
  /** Clients in listClients order (the bot's "finish the interview" buttons follow it). */
  clients: UserDoc[];
  /** Most-active first, the same ranking as the owner table. */
  ranked: TrainerReportRow[];
  active7: number;
  activePct: number;
}

// The weekly report data, shared by the bot's /trreport text table and the app's Report tab.
// Retention snapshot: active in the last 7 days / total clients, in the trainer's timezone.
export async function trainerReportData(db: D1Database, trainer: UserDoc): Promise<TrainerReport> {
  const clients = await listClients(db, trainer._id);
  const [eventCounts, planStatus] = await Promise.all([
    eventCountsByUser(db).catch(() => new Map<number, { workouts: number; checkins: number; nutrition: number; steps: number }>()),
    planStatusByUser(db).catch(() => new Map<number, { active: boolean; draft: boolean }>()),
  ]);
  const todayStr = localParts(trainer.profile.timezone).date;
  const active7 = clients.filter((c) => c.lastSeenAt && c.lastSeenAt.toISOString().slice(0, 10) >= isoDateMinus(todayStr, 7)).length;
  const activePct = clients.length ? Math.round((active7 / clients.length) * 100) : 0;
  const zero = { workouts: 0, checkins: 0, nutrition: 0, steps: 0 };
  const ranked: TrainerReportRow[] = [...clients]
    .map((u) => ({ u, ev: eventCounts.get(u._id) ?? zero, ps: planStatus.get(u._id), prog: interviewProgress(u.profile) }))
    .sort((a, b) => {
      const sum = (e: typeof zero) => e.workouts + e.checkins + e.nutrition + e.steps;
      return sum(b.ev) - sum(a.ev);
    });
  return { clients, ranked, active7, activePct };
}
