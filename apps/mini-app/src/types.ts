// This app's central shared types, sourced from the OpenAPI contract instead of hand-declared --
// packages/contracts/openapi.yaml is now the single source of truth for every /api/v2/* response
// shape (verified against the real src/webapp/*.ts handlers), and this file only re-exports or
// derives from its generated output. Run `npm run generate:contracts` (from the repo root) after
// editing the spec, before `npm run typecheck:webapp` -- a stale packages/contracts/generated.ts
// will typecheck against yesterday's contract, not today's.
//
// View-LOCAL response types (declared inline inside App.tsx/Workspace.tsx/etc. for a single
// screen's own fetch) are NOT centralized here -- that split is a deliberate, pre-existing
// convention of this app (see e.g. Workspace.tsx's own comment on ClientCardPayload), not
// something this contract migration changes.
import type { components, operations } from "../../../packages/contracts/generated";

type Schemas = components["schemas"];

/** The celebration payload saveWorkout() returns (PRs, badges, level). Derived from the
 *  operation rather than hand-declared, so a change to the handler's response shape has to go
 *  through the contract to reach this app -- exactly the drift ADR-0005 exists to stop. */
export type SaveResponse = operations["saveWorkout"]["responses"][200]["content"]["application/json"]["data"];
export type TrainerDirectory = operations["listTrainers"]["responses"][200]["content"]["application/json"]["data"];

/** The JSON request body an operation accepts, per the contract.
 *
 *  The contract has typed RESPONSES since ADR-0005, but request bodies were assembled as plain
 *  object literals and arrived at the handler as `unknown` -- so nothing checked what the app
 *  SENT. That asymmetry shipped a real break: the plan editor sent the new exercise name as
 *  `value` while the handler read `name`, which typechecked, passed the unit suite (it
 *  hand-wrote the server's spelling) and 400'd for every user. Pair this with `typedBody()` in
 *  api.ts so a mistyped or unknown field is a compile error instead. */
export type RequestBody<Op extends keyof operations> =
  operations[Op] extends { requestBody: { content: { "application/json": infer B } } } ? B : never;

export interface V2Envelope<T> {
  data: T;
  meta?: { version: 2; requestId?: string };
}

export interface V2Failure {
  error: { code: string; message: string; requestId?: string; retryable?: boolean };
}

export type Dashboard = Schemas["Dashboard"];
export type TrainerInvite = Schemas["TrainerInvite"];
export type TrainerProspectInvite = Schemas["TrainerProspectInvite"];
export type WorkoutToday = Schemas["WorkoutToday"];
export type WorkoutHistoryItem = Schemas["WorkoutHistoryItem"];
export type TrainerVoiceProposal = Schemas["TrainerVoiceProposal"];
export type TrainerLogDay = operations["getTrainerLog"]["responses"][200]["content"]["application/json"]["data"];
export type TrainerLogSaved = operations["saveTrainerLog"]["responses"][200]["content"]["application/json"]["data"];
export type WorkoutCopyExercise = Schemas["WorkoutCopyExercise"];
export type Plan = Schemas["Plan"];
/** One saved template's content, for the trainer's preview before assigning it. */
export type TrainerTemplatePreview = Schemas["TrainerTemplatePreview"];
export type Nutrition = Schemas["Nutrition"];
export type ProfilePayload = Schemas["ProfilePayload"];
export type SettingsPayload = Schemas["SettingsPayload"];
export type BuddyInfo = Schemas["BuddyInfo"];
export type ChallengesPayload = Schemas["ChallengesPayload"];
export type InjuryPayload = Schemas["InjuryPayload"];
export type BoardsPayload = Schemas["BoardsPayload"];
export type RecordsPayload = Schemas["RecordsPayload"];
export type WeekCardStats = NonNullable<Schemas["WeekCardResponse"]["stats"]>;
export type WeekCardResponse = Schemas["WeekCardResponse"];
export type PlatesResponse = Schemas["PlatesResponse"];
export type LibraryProgram = Schemas["LibraryResponse"]["programs"][number];
export type LibraryResponse = Schemas["LibraryResponse"];
export type SquadInfo = Schemas["SquadInfo"];
export type SquadEntry = Schemas["SquadInfo"]["entries"][number];
export type TrainerRequest = Schemas["TrainerRequest"];
// What /api/v2/trainer/profile's GET returns for the caller's own v2_trainers row (null = never
// applied). Was a separate, narrower hand-typed `TrainerApplication` before this contract existed
// -- App.tsx's own copy didn't declare approach/experienceYears/priceOnline/accepting even though
// the backend always returns them (same route Workspace.tsx's richer edit screen already used).
export type TrainerProfile = Schemas["TrainerProfile"];
export type TrainerQuestion = Schemas["TrainerQuestion"];
export type TrainerTemplate = Schemas["TrainerTemplate"];
export type SchedulePayload = Schemas["SchedulePayload"];
export type FinancePayload = Schemas["FinancePayload"];
export type CoachThread = Schemas["CoachThread"];
export type ChatThread = Schemas["ChatThread"];
export type ReadyProgram = Schemas["ReadyProgram"];
export type ClientCardPayload = Schemas["ClientCardPayload"];
export type OwnerUsers = Schemas["OwnerUsers"];

export interface ProfilePhoto {
  id: number;
  takenAt: string;
}

export type FoodSearchItem = Schemas["FoodSearchItem"];
export type GroceryLine = Schemas["GroceryLine"];
export type MealPlanDay = Schemas["MealPlanDay"];

// Mirrors src/domain/analysis.ts / src/domain/progression.ts -- codes, not prose. Derived by
// indexed access rather than hand-declared, so a new zone/group added to the domain and threaded
// through the contract shows up here automatically on the next `generate:contracts`.
export type MuscleGroup = Dashboard["volume"][number]["group"];
export type VolumeZone = Dashboard["volume"][number]["zone"];

// Mirrors src/domain/recovery.ts -- codes, not prose, so the UI renders them in the viewer's language.
export type RecoveryLabel = Dashboard["recovery"]["label"];
export type RecoveryFactor = Schemas["RecoveryFactor"];
export type RecoveryFactorCode = RecoveryFactor["code"];

// Mirrors src/domain/mesocycle.ts.
export type MesoPhase = NonNullable<Plan["mesocycle"]>["phase"];
export type Mesocycle = NonNullable<Plan["mesocycle"]>;

/** A plan edit or feedback the coach suggests; `target` is the exercise name to send as expectName. */
export type CoachAction = Schemas["CoachAction"];

/** Inbox feed item kinds; a kind the server adds reaches the app through openapi.yaml. */
export type InboxKind = operations["getInbox"]["responses"][200]["content"]["application/json"]["data"]["items"][number]["kind"];

/** A client's week, recent workouts and quests, next to their question in the trainer inbox. */
export type ClientSnapshot = Schemas["ClientSnapshot"];
