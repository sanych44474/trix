// The one table of Mini App handler routes, read by v2Api.ts: /api/v2/X reaches the handler for the
// internal path /api/X, matched on whole path segments. The unversioned /api/* surface itself is
// removed (ADR-0006); /api/X is only the path the handlers see.
// Entries are in order of precedence: a more specific path must come before the path it sits under.
import { handleStravaApi } from "./stravaApi";
import { handleWorkoutApi } from "./workoutApi";
import { handlePlanApi } from "./planApi";
import { handleNutritionApi } from "./nutritionApi";
import { handleProfileApi, handleOnboardingApi } from "./profileApi";
import { handleSettingsApi } from "./settingsApi";
import { handleQuickLogApi } from "./quickLogApi";
import { handleTrainingExtrasApi } from "./trainingExtrasApi";
import { handleExtrasApi } from "./extrasApi";
import { handleSquadsApi } from "./squadApi";
import { handleTrainerApi } from "./trainerApi";
import { handleTrainerLogApi } from "./trainerLogApi";
import { handleTrainerScheduleApi } from "./trainerScheduleApi";
import { handleOwnerApi } from "./ownerApi";
import { handleCoachApi } from "./coachApi";
import { handleBuddyApi } from "./buddyApi";
import { handleMediaApi } from "./mediaApi";
import { handleChatApi } from "./chatApi";
import { handleDailyApi } from "./dailyApi";
import { handleProgramsApi } from "./programsApi";
import { handlePolicyApi } from "./policyApi";
import { handleChallengesApi, handleInjuriesApi, handleBoardsApi, handleClientErrorApi, handleAppEventApi } from "./miscApi";
import type { Env } from "../types";

export type MiniAppHandler = (req: Request, url: URL, env: Env, ctx?: ExecutionContext) => Promise<Response>;

interface MiniAppRoute {
  /** The internal path the handler sees, e.g. /api/trainer. The public path is /api/v2 plus the same suffix. */
  path: string;
  handler: MiniAppHandler;
}

const MINI_APP_ROUTES: readonly MiniAppRoute[] = [
  { path: "/api/workout", handler: handleWorkoutApi },
  { path: "/api/plan", handler: handlePlanApi },
  { path: "/api/nutrition", handler: handleNutritionApi },
  { path: "/api/profile", handler: handleProfileApi },
  { path: "/api/onboarding", handler: handleOnboardingApi },
  { path: "/api/settings", handler: handleSettingsApi },
  { path: "/api/log", handler: handleQuickLogApi },
  { path: "/api/cardio", handler: handleTrainingExtrasApi },
  { path: "/api/standards", handler: handleTrainingExtrasApi },
  { path: "/api/comeback", handler: handleTrainingExtrasApi },
  { path: "/api/checkin/adaptive", handler: handleTrainingExtrasApi },
  { path: "/api/trainer/profile", handler: handleExtrasApi },
  { path: "/api/trainer/invite", handler: handleExtrasApi },
  { path: "/api/trainer/sessions", handler: handleTrainerScheduleApi },
  { path: "/api/trainer/finance", handler: handleTrainerScheduleApi },
  { path: "/api/trainer/log", handler: handleTrainerLogApi },
  { path: "/api/trainer/voice", handler: handleTrainerLogApi },
  { path: "/api/trainer", handler: handleTrainerApi },
  { path: "/api/owner", handler: handleOwnerApi },
  { path: "/api/coach", handler: handleCoachApi },
  { path: "/api/records", handler: handleExtrasApi },
  { path: "/api/weekcard", handler: handleExtrasApi },
  { path: "/api/story", handler: handleExtrasApi },
  { path: "/api/support", handler: handleExtrasApi },
  { path: "/api/inbox", handler: handleExtrasApi },
  { path: "/api/strava", handler: handleStravaApi },
  { path: "/api/photocompare", handler: handleExtrasApi },
  { path: "/api/whatsnew", handler: handleExtrasApi },
  { path: "/api/plates", handler: handleExtrasApi },
  { path: "/api/requests", handler: handleExtrasApi },
  { path: "/api/trainers", handler: handleExtrasApi },
  { path: "/api/library", handler: handleExtrasApi },
  { path: "/api/squads", handler: handleSquadsApi },
  { path: "/api/chat", handler: handleChatApi },
  { path: "/api/programs", handler: handleProgramsApi },
  { path: "/api/media", handler: handleMediaApi },
  { path: "/api/buddy", handler: handleBuddyApi },
  { path: "/api/challenges", handler: handleChallengesApi },
  { path: "/api/injuries", handler: handleInjuriesApi },
  { path: "/api/boards", handler: handleBoardsApi },
  { path: "/api/policy", handler: handlePolicyApi },
  { path: "/api/client-error", handler: handleClientErrorApi },
  { path: "/api/event", handler: handleAppEventApi },
  { path: "/api/wellbeing", handler: handleDailyApi },
  { path: "/api/survey", handler: handleDailyApi },
];

/** The route a v2 path reaches: /api/v2/X matches the entry for /api/X on whole path segments. */
export function v2RouteFor(pathname: string): { route: MiniAppRoute; legacyPath: string } | null {
  if (!pathname.startsWith("/api/v2/")) return null;
  const legacyPath = `/api${pathname.slice("/api/v2".length)}`;
  const route = MINI_APP_ROUTES.find((r) => legacyPath === r.path || legacyPath.startsWith(`${r.path}/`));
  return route ? { route, legacyPath } : null;
}
