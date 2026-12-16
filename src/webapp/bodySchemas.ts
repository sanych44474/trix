// Request-body schemas for the JSON write routes of /api/*. One place, so a handler cannot read a
// field the contract does not name (the `value` vs `name` P0) and test/contract-bodies.test.ts can
// check each schema against packages/contracts/openapi.yaml (ADR-0005).
//
// A schema checks the envelope the spec names: required fields present, right JSON type. Business
// ranges and per-action rules stay in the handler or its domain validator (plan edits, nutrition
// actions, validateAnswers, validateSaveBody) and answer with their own 400. Where a handler is
// tolerant on purpose, the field is `anyValue()` or `lenient(...)` and the comment says why.
import { type FieldSchema, anyValue, arrayOf, bool, looseObject, num, object, oneOf, optional, str, strOrNum } from "./validate";
import { validateSaveBody } from "./workout";

export const MAX_DRAFT_CHARS = 60_000;

// ---- chat / coach ----
export const chatSend = object({ with: optional(num()), text: str() });
export const chatDraft = object({ with: optional(num()) }); // a non-trainer is refused (403) before the peer is looked up
export const coachAsk = object({
  question: str(),
  history: optional(arrayOf(anyValue())), // the handler keeps the last six well-formed turns
});
export const coachFeedback = object({ summary: str(), original: optional(str()) });

// ---- workout ----
export const workoutFeel = object({ date: str(), feel: str() });
export const workoutCustom = object({ name: str({ max: 200 }) });
export const workoutRest = object({ seconds: num({ min: 30, max: 900 }) });
export const workoutDraft = object({ body: str({ max: MAX_DRAFT_CHARS }) });
/** The save body keeps its own lenient, filtering parse (an untouched exercise row is skipped, not
 * rejected), so this adapter only reports its verdict in the validator's shape. */
export const workoutSave: FieldSchema<Exclude<ReturnType<typeof validateSaveBody>, { error: string }>> = {
  parse(value) {
    const v = validateSaveBody(value);
    return "error" in v ? { ok: false, error: v.error } : { ok: true, value: v };
  },
};

// ---- quick log ----
const QUICK_LOG_KINDS = ["water", "workout", "steps", "measure", "checkin", "food", "cardio"] as const;
export const quickLog = object({
  kind: oneOf(QUICK_LOG_KINDS),
  text: optional(str()),
  key: optional(str()),
  ml: optional(num()),
  steps: optional(num()),
  name: optional(str()),
  sets: optional(num()),
  reps: optional(num()),
  weight: optional(num()),
  energy: optional(num()),
  sleep: optional(num()),
  stress: optional(num()),
});

// ---- plan, nutrition, settings, profile ----
const PLAN_ACTIONS = ["weight", "sets", "wmode", "video", "link", "del", "move", "swap", "add", "note", "technique", "meso", "dayadd", "daydel", "dayname", "dayswap", "fitkit", "difficulty"] as const;
export const planEdit = looseObject({
  action: oneOf(PLAN_ACTIONS),
  clientId: optional(num()),
  weekday: optional(num()),
  index: optional(num()),
  value: optional(strOrNum()), // the handler stringifies it
  name: optional(str()), // deprecated spelling of `value`
  expectName: optional(str()),
  dir: optional(str()),
  catalogId: optional(str()),
  freeExerciseId: anyValue(), // a non-string is ignored by the handler, not rejected
  group: optional(str()),
  on: anyValue(), // truthiness switches the mesocycle
  other: optional(num()),
  equipment: optional(str()),
  version: optional(str()),
});

const NUTRITION_ACTIONS = ["del", "scale", "grams", "macros", "recipe", "recover", "readd", "dbsearch", "dbadd", "barcode", "grocery", "grocery_send", "mealplan_regen", "mealplan_item_del", "mealplan_item_scale", "mealplan_item_grams", "add_items"] as const;
export const nutritionAction = looseObject({
  action: oneOf(NUTRITION_ACTIONS),
  items: anyValue(), // each item is checked by the add_items validator
  index: optional(num()),
  factor: optional(num()),
  grams: optional(num()),
  kcal: optional(num()),
  protein: optional(num()),
  fats: optional(num()),
  carbs: optional(num()),
  ri: optional(num()),
  q: optional(str()),
  code: optional(strOrNum()),
  name: optional(str()),
  brand: optional(str()),
  per100: anyValue(),
  days: optional(num()),
  dayIndex: optional(num()),
  mealIndex: optional(num()),
  itemIndex: optional(num()),
});

const SETTINGS_ACTIONS = ["remToggle", "vacation", "lang", "cycle", "compete", "progression", "feedback", "export", "export_json", "leaveTrainer", "deleteAccount"] as const;
export const settingsAction = looseObject({
  action: oneOf(SETTINGS_ACTIONS),
  key: optional(str()),
  off: anyValue(), // a flag for `progression`, a count for `vacation`: the action decides
  days: optional(num()),
  lang: optional(str()),
  on: anyValue(),
  auto: anyValue(),
  exercise: optional(str()),
  capKg: anyValue(), // number, or null to clear; kept raw because optional() would turn null into "absent"
  lastStart: optional(str()),
  len: optional(num()),
  alias: optional(str()),
  text: optional(str()),
  confirm: anyValue(), // only `true` confirms
  delivery: optional(str()),
});

/** Profile and onboarding answers are a partial update by contract: an invalid field is dropped
 * and keeps its old value (domain/onboardingAnswers.ts validateAnswers). Only the envelope (a JSON
 * object) is checked here. */
export const answersPatch = looseObject({});
export const onboardingDraft = object({ answers: looseObject({}), answered: num({ int: true, min: 0 }), total: num({ int: true, min: 1, max: 30 }) });

// ---- small routes ----
export const policyAccept = object({ version: str({ min: 1, max: 40 }) });
export const codeBody = object({ code: str({ max: 60 }) });
export const supportInvoiceBody = object({ stars: num({ int: true }) });
export const programPick = object({ id: str() });
export const checkinAdaptive = object({ text: str() });
export const appEvents = object({ events: arrayOf(anyValue()) }); // the handler keeps the well-formed names and drops the rest
export const clientError = object({
  message: str(),
  // Tolerant on purpose: this route reports that something already broke on the client, so odd
  // metadata must not make it reject the very report.
  source: anyValue(),
  line: anyValue(),
  surface: anyValue(),
});
export const comeback = object({
  answers: looseObject({ feel: str(), goals: str(), weight: str(), changed: str() }), // choices are checked against the step buttons
  decision: oneOf(["keep", "adjust", "recreate"] as const),
});
export const squadAction = object({ action: oneOf(["create", "join", "leave"] as const), title: optional(str()), code: optional(str()), id: optional(num()) });
export const trainerRequestChoice = object({ id: num({ int: true, min: 1 }), action: oneOf(["accept", "decline"] as const) });
export const trainerPick = object({ trainerId: num({ int: true, min: 1 }), note: optional(str({ max: 300 })) });
export const inviteCreate = object({ name: str({ max: 60 }) });
/** A partial patch: an invalid field is dropped (`lenient`/`anyValue`), a new application needs `name`. */
export const trainerProfile = object({
  name: lenientStr(),
  bio: lenientStr(),
  specialization: lenientStr(),
  approach: lenientStr(),
  city: lenientStr(),
  contact: lenientStr(),
  experienceYears: anyValue(),
  priceOnline: anyValue(),
  accepting: anyValue(),
});

function lenientStr(): FieldSchema<string | undefined> {
  return { parse: (value) => ({ ok: true, value: typeof value === "string" ? value : undefined }) };
}

// ---- owner ----
export const ownerAnnounce = object({ text: str(), after: optional(num()) });
export const ownerImage = object({ prompt: str() });
export const ownerFeedbackReply = object({ text: str() });
export const ownerFeedbackUpdate = object({ status: optional(str()), category: optional(str()), notify: anyValue() });
export const ownerCleanup = object({ confirm: optional(bool()) });

// ---- trainer ----
export const trainerText = object({ text: str() });
export const trainerTemplates = object({
  action: oneOf(["create", "delete", "assign"] as const),
  id: optional(num()),
  name: anyValue(), // trimmed and bounded by the handler
  fromClientId: optional(num()),
  clientId: optional(num()),
});
export const trainerShareTemplate = object({ templateId: num(), mode: oneOf(["library", "link"] as const) });
export const trainerSharePlan = object({ name: str() });
export const trainerShareAssign = object({ templateId: num(), clientIds: arrayOf(num({ int: true, min: 1 })) });
export const trainerClientCard = object({ healthNotes: anyValue(), personalNotes: anyValue(), birthday: anyValue() }); // textField() in the handler
export const trainerClientNote = object({ note: anyValue() });
export const trainerClientFlag = object({ flagged: bool() });
export const trainerClientDraft = object({ decision: oneOf(["assign", "discard", "postpone"] as const) });
export const trainerClientNoBody = looseObject({});
export const trainerLog = looseObject({ clientId: num(), date: optional(str()), baseSavedAt: optional(str()), entries: arrayOf(anyValue()) }); // each entry: validateSaveBody
export const trainerVoice = object({ clientId: num(), text: str(), date: optional(str()) });
export const trainerSessions = object({
  action: oneOf(["create", "status", "reschedule", "delete"] as const),
  id: optional(num()),
  clientId: optional(num()),
  startsAt: anyValue(), // isoInstant() in the handler
  durationMin: anyValue(), // a non-number falls back to 60
  price: anyValue(), // money() in the handler
  note: anyValue(), // noteField() in the handler
  status: optional(str()),
});
export const trainerFinance = object({
  action: oneOf(["pay", "delete"] as const),
  id: optional(num()),
  clientId: optional(num()),
  amount: anyValue(), // money() in the handler
  currency: anyValue(),
  paidOn: anyValue(),
  note: anyValue(),
});

/** The routes whose bodies the contract test checks against openapi.yaml: "METHOD path" -> schema. */
export const SPEC_BODY_SCHEMAS: Record<string, FieldSchema<unknown>> = {
  "POST /api/v2/workout/save": workoutSave,
  "POST /api/v2/workout/feel": workoutFeel,
  "POST /api/v2/workout/custom": workoutCustom,
  "PUT /api/v2/workout/draft": workoutDraft,
  "POST /api/v2/workout/rest": workoutRest,
  "POST /api/v2/log": quickLog,
  "POST /api/v2/plan": planEdit,
  "POST /api/v2/nutrition": nutritionAction,
  "POST /api/v2/settings": settingsAction,
  "POST /api/v2/profile": answersPatch,
  "POST /api/v2/onboarding": answersPatch,
  "POST /api/v2/onboarding/draft": onboardingDraft,
  "POST /api/v2/policy/accept": policyAccept,
  "POST /api/v2/challenges": codeBody,
  "POST /api/v2/library": codeBody,
  "POST /api/v2/support/invoice": supportInvoiceBody,
  "POST /api/v2/programs": programPick,
  "POST /api/v2/checkin/adaptive": checkinAdaptive,
  "POST /api/v2/comeback": comeback,
  "POST /api/v2/event": appEvents,
  "POST /api/v2/client-error": clientError,
  "POST /api/v2/squads": squadAction,
  "POST /api/v2/requests": trainerRequestChoice,
  "POST /api/v2/trainers": trainerPick,
  "POST /api/v2/trainer/invite": inviteCreate,
  "POST /api/v2/trainer/profile": trainerProfile,
  "POST /api/v2/chat": chatSend,
  "POST /api/v2/chat/draft": chatDraft,
  "POST /api/v2/coach/ask": coachAsk,
  "POST /api/v2/coach/feedback": coachFeedback,
  "POST /api/v2/owner/announce": ownerAnnounce,
  "POST /api/v2/owner/image": ownerImage,
  "POST /api/v2/owner/cleanup": ownerCleanup,
  "POST /api/v2/owner/feedback/{id}": ownerFeedbackUpdate,
  "POST /api/v2/trainer/broadcast": trainerText,
  "POST /api/v2/trainer/question/{id}/answer": trainerText,
  "POST /api/v2/trainer/templates": trainerTemplates,
  "POST /api/v2/trainer/share/template": trainerShareTemplate,
  "POST /api/v2/trainer/share/plan": trainerSharePlan,
  "POST /api/v2/trainer/share/assign": trainerShareAssign,
  "POST /api/v2/trainer/client/{id}/card": trainerClientCard,
  "POST /api/v2/trainer/client/{id}/note": trainerClientNote,
  "POST /api/v2/trainer/client/{id}/flag": trainerClientFlag,
  "POST /api/v2/trainer/client/{id}/draft": trainerClientDraft,
  "POST /api/v2/trainer/log": trainerLog,
  "POST /api/v2/trainer/voice": trainerVoice,
  "POST /api/v2/trainer/sessions": trainerSessions,
  "POST /api/v2/trainer/finance": trainerFinance,
};
