import type { MealItem, NutritionTargets, UserProfile } from "../types";
import { isUnder16 } from "./ageRules";

// Per-100g macros from USDA/OFF (the source of truth — the LLM never invents these).
export interface Per100g {
  kcal: number;
  protein: number;
  fats: number;
  carbs: number;
}

/** Daily targets for the nutritionist. Prefer the training plan's macros (already tailored by
 * the plan AI); otherwise derive deterministically (Mifflin-St-Jeor + activity + goal). */
export function computeTargets(profile: UserProfile, planNutrition?: NutritionTargets): NutritionTargets {
  if (planNutrition && planNutrition.calories > 0) return noDeficitUnder16(profile, planNutrition);

  const kg = profile.weightKg ?? 75;
  const cm = profile.heightCm ?? 175;
  let calories = maintenanceRaw(profile);

  const goal = (profile.goal ?? "").toLowerCase();
  // Under 16 there is no deficit (ADR-0019): a fat-loss goal trains at maintenance.
  if (/(fat|схуд|похуд|loss|cut)/.test(goal)) calories *= isUnder16(profile.age) ? 1 : 0.8;
  else if (/(gain|муск|маса|bulk|сил)/.test(goal)) calories *= 1.1;

  calories = floored(profile, calories);
  // Protein and fat per kg of a REFERENCE weight: above BMI 27 the extra kilos are mostly fat,
  // and 2 g/kg of total weight at 130 kg (260 g) plus fat left no room for any carbs at all.
  const hM = cm / 100;
  const refKg = Math.min(kg, 27 * hM * hM);
  const protein = Math.round(2 * refKg); // 2 g/kg
  // Fat: at least 0.8 g/kg and a quarter of the energy (hormonal health floor).
  const fats = Math.round(Math.max(0.8 * refKg, (calories * 0.25) / 9));
  const carbs = Math.max(0, Math.round((calories - protein * 4 - fats * 9) / 4));
  return { calories, protein, fats, carbs };
}

// Mifflin-St-Jeor BMR times the activity factor, with the same defaults as computeTargets.
function maintenanceRaw(profile: UserProfile): number {
  const kg = profile.weightKg ?? 75;
  const cm = profile.heightCm ?? 175;
  const age = profile.age ?? 30;
  const bmr = 10 * kg + 6.25 * cm - 5 * age + (profile.sex === "female" ? -161 : 5);
  const base = profile.lifestyle === "active" ? 1.6 : profile.lifestyle === "moderate" ? 1.45 : 1.3;
  return bmr * (base + Math.min(profile.daysPerWeek ?? 0, 5) * 0.03);
}

// Hard floor: below it a "diet" is a crash diet, whatever the formula says.
function floored(profile: UserProfile, calories: number): number {
  return Math.max(profile.sex === "female" ? 1200 : 1500, Math.round(calories / 10) * 10);
}

/** The person's maintenance kcal (no goal adjustment), rounded and floored like computeTargets. */
export function maintenanceCalories(profile: UserProfile): number {
  return floored(profile, maintenanceRaw(profile));
}

/** The under-16 clamp (ADR-0019): for a known age below 16, targets under maintenance are raised to
 *  it, the added energy going to carbs (protein and fat are kept). Anyone else, and targets already
 *  at or above maintenance, come back unchanged (the same object). Every path that sets or shows
 *  calorie targets runs through this: computeTargets (so every plan source and the profile
 *  recompute), restDayTargetsFor (every rest day built), planNutrition (the AI plan) and
 *  shownTargets (the dashboard and the Fuel screen, for targets stored earlier). The
 *  adaptive-calorie job instead never cuts under 16 (adaptiveCalories.ts). */
export function noDeficitUnder16(profile: UserProfile, targets: NutritionTargets): NutritionTargets {
  if (!isUnder16(profile.age)) return targets;
  const floor = maintenanceCalories(profile);
  if (!(targets.calories < floor)) return targets;
  return { ...targets, calories: floor, carbs: Math.max(0, Math.round((targets.carbs ?? 0) + (floor - targets.calories) / 4)) };
}

/** The rest day of a training day for this person: restDayTargets, never below maintenance under 16
 *  (a lighter rest day every week would add up to a weekly deficit). */
export function restDayTargetsFor(profile: UserProfile, day: NutritionTargets): NutritionTargets {
  return noDeficitUnder16(profile, restDayTargets(day));
}

/** Stored training-day and rest-day targets as they are shown and measured against. Under 16 both
 *  are clamped; a clamped training day gets its rest day derived from it. Others: unchanged. */
export function shownTargets(
  profile: UserProfile,
  nutrition?: NutritionTargets | null,
  rest?: NutritionTargets | null,
): { targets?: NutritionTargets; restTargets?: NutritionTargets } {
  const targets = nutrition ? noDeficitUnder16(profile, nutrition) : undefined;
  const restTargets = targets && targets !== nutrition ? restDayTargetsFor(profile, targets) : rest ? noDeficitUnder16(profile, rest) : undefined;
  return { ...(targets ? { targets } : {}), ...(restTargets ? { restTargets } : {}) };
}

/** An AI plan's nutrition. With weight and height the formula targets are pinned (the model is told
 *  them but doesn't reliably copy them) and the rest day follows them; without, the model's numbers
 *  stay, clamped by noDeficitUnder16, and a clamped day gets a rest day derived from it. */
export function planNutrition(
  profile: UserProfile,
  ai: NutritionTargets,
  aiRest?: NutritionTargets,
): { nutrition: NutritionTargets; restDayNutrition?: NutritionTargets } {
  if (profile.weightKg && profile.heightCm) {
    const formula = computeTargets(profile);
    return { nutrition: { ...ai, ...formula }, restDayNutrition: restDayTargetsFor(profile, formula) };
  }
  const nutrition = noDeficitUnder16(profile, ai);
  if (nutrition !== ai) return { nutrition, restDayNutrition: restDayTargetsFor(profile, nutrition) };
  return { nutrition, ...(aiRest && typeof aiRest.calories === "number" ? { restDayNutrition: noDeficitUnder16(profile, aiRest) } : {}) };
}

const MEAL_WEIGHTS: Record<number, number[]> = {
  3: [0.3, 0.4, 0.3],
  4: [0.25, 0.32, 0.3, 0.13],
  5: [0.2, 0.1, 0.32, 0.25, 0.13],
};

/** Split daily targets across N meals by fixed weights (equal split if N is unusual). */
/** Rest-day macros from the training-day ones: protein and fat stay, the ~12% fewer calories
 *  come out of carbs (never below half of them), and the calories are the sum of the macros so
 *  the numbers always add up. Pure; test/parsers.test.ts. */
export function restDayTargets(n: NutritionTargets): NutritionTargets {
  const carbs = Math.max(Math.round(n.carbs * 0.5), Math.round((n.calories * 0.88 - n.protein * 4 - n.fats * 9) / 4));
  return { calories: Math.round((n.protein * 4 + n.fats * 9 + carbs * 4) / 10) * 10, protein: n.protein, fats: n.fats, carbs };
}

export function splitMeals(targets: NutritionTargets, mealsPerDay: number): NutritionTargets[] {
  const weights = MEAL_WEIGHTS[mealsPerDay] ?? Array.from({ length: mealsPerDay }, () => 1 / mealsPerDay);
  return weights.map((w) => ({
    calories: Math.round(targets.calories * w),
    protein: Math.round(targets.protein * w),
    fats: Math.round(targets.fats * w),
    carbs: Math.round(targets.carbs * w),
  }));
}

/** Reject implausible per-100g macros before they poison a meal. USDA is reliable, but the
 * Open Food Facts fallback returns random branded products with zero/garbage macros — those
 * later get scaled to fill the calorie target and produce impossible meals (e.g. 72 g fat,
 * 3 g protein). A food is plausible only if its reported kcal roughly matches its Atwater
 * macro energy and the macros don't exceed ~100 g per 100 g. */
export function isPlausiblePer100g(p: Per100g): boolean {
  if (!(p.kcal > 0)) return false;
  if (p.protein < 0 || p.fats < 0 || p.carbs < 0) return false;
  if (p.protein + p.fats + p.carbs > 105) return false; // can't weigh >100 g per 100 g
  const macroKcal = p.protein * 4 + p.fats * 9 + p.carbs * 4;
  if (macroKcal <= 0) return false;
  const ratio = macroKcal / p.kcal;
  return ratio > 0.6 && ratio < 1.6; // reported kcal must track the macros
}

// Condiments/seasonings are flavor, not macro fillers. The least-squares solver is blind to
// food type, so without a ceiling it will happily scale "soy sauce" to 135 g to close a macro
// gap. Cap such foods at a realistic seasoning amount; whole foods stay uncapped (Infinity).
const CONDIMENT_CAP_G = 30;
const CONDIMENT_HINTS = [
  "soy sauce", "fish sauce", "oyster sauce", "hot sauce", "worcestershire", "teriyaki",
  "ketchup", "mustard", "mayo", "mayonnaise", "vinegar", "dressing", "syrup", "honey",
  "olive oil", "vegetable oil", "sesame oil", "coconut oil", "oil", "butter", "salt",
  "pepper", "spice", "seasoning", "pesto",
];
function portionCapGrams(food: string): number {
  const f = food.toLowerCase();
  return CONDIMENT_HINTS.some((h) => f.includes(h)) ? CONDIMENT_CAP_G : Infinity;
}

/** Solve candidate-food grams so the meal approximates ALL of its macro targets (kcal,
 * protein, fats, carbs) — not just calories. Calorie-only scaling left protein wildly off
 * (one meal 105 g, the next 3 g). The objective is a weighted relative least-squares
 * E = Σ Wₘ·((totalₘ − targetₘ)/targetₘ)²  with calories & protein weighted highest; it is
 * quadratic in the grams, so steepest descent with an exact (closed-form) line-search step
 * converges in a handful of iterations with no tuning. Grams are clamped to ≥5 g and rounded
 * to 5 g; macros are recomputed from the real per-100g data. */
export function solvePortions(
  candidates: { food: string; grams: number; per100g: Per100g }[],
  target: NutritionTargets,
): MealItem[] {
  const n = candidates.length;
  if (!n) return [];
  // bᵢ = per-100g macros / target  →  totalₘ/targetₘ = Σ bᵢₘ·gᵢ. A zero target drops out.
  const tgt = [target.calories, target.protein, target.fats, target.carbs];
  const imp = [4, 3, 0.6, 0.6]; // importance: calories ≈ protein ≫ fats ≈ carbs
  const w = tgt.map((tm, m) => (tm > 0 ? imp[m] : 0));
  const b = candidates.map((c) => {
    const v = [c.per100g.kcal, c.per100g.protein, c.per100g.fats, c.per100g.carbs];
    return v.map((vm, m) => (tgt[m] > 0 ? vm / 100 / tgt[m] : 0));
  });
  const cap = candidates.map((c) => portionCapGrams(c.food));
  const g = candidates.map((c, i) => Math.min(cap[i], Math.max(5, c.grams || 5)));
  for (let iter = 0; iter < 200; iter++) {
    // relative residual per macro: ρₘ = Σ bᵢₘ·gᵢ − 1
    const rho = w.map((_, m) => {
      let s = 0;
      for (let i = 0; i < n; i++) s += b[i][m] * g[i];
      return s - 1;
    });
    // gradient ∇ᵢ = Σ 2·wₘ·ρₘ·bᵢₘ
    const grad = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) for (let m = 0; m < 4; m++) grad[i] += 2 * w[m] * rho[m] * b[i][m];
    let gg = 0;
    for (let i = 0; i < n; i++) gg += grad[i] * grad[i];
    if (gg < 1e-12) break;
    // exact step for the quadratic: α = (∇·∇)/(∇ᵀH∇), H = 2·Σₘ wₘ·bₘ⊗bₘ.
    const bgrad = w.map((_, m) => {
      let s = 0;
      for (let j = 0; j < n; j++) s += b[j][m] * grad[j];
      return s;
    });
    let gHg = 0;
    for (let i = 0; i < n; i++) {
      let hi = 0;
      for (let m = 0; m < 4; m++) hi += 2 * w[m] * b[i][m] * bgrad[m];
      gHg += grad[i] * hi;
    }
    if (gHg < 1e-12) break;
    const alpha = gg / gHg;
    for (let i = 0; i < n; i++) g[i] = Math.min(cap[i], Math.max(5, g[i] - alpha * grad[i]));
  }
  return candidates.map((c, i) => {
    const grams = Math.min(cap[i], Math.max(5, Math.round(g[i] / 5) * 5));
    const f = grams / 100;
    return {
      food: c.food,
      grams,
      kcal: Math.round(c.per100g.kcal * f),
      protein: Math.round(c.per100g.protein * f),
      fats: Math.round(c.per100g.fats * f),
      carbs: Math.round(c.per100g.carbs * f),
    };
  });
}

/** Sum a meal's items into meal-level macros. */
/** Per-100g macros implied by a corrected total for a known portion weight — the value cached
 * so later lookups of the same food use the correction automatically. Shared by the chat macro
 * editor and the Mini App's macro-edit action; previously reimplemented identically in both. */
export function per100gCorrectionFrom(kcal: number, protein: number, fats: number, carbs: number, grams: number): Per100g {
  return {
    kcal: Math.round((kcal / grams) * 100),
    protein: Math.round((protein / grams) * 100),
    fats: Math.round((fats / grams) * 100),
    carbs: Math.round((carbs / grams) * 100),
  };
}

interface ScalableMeal {
  kcal: number;
  protein: number;
  fats: number;
  carbs: number;
  grams?: number;
}

/** Scale a logged meal entry's macros (and grams, if known) by a factor — portion buttons
 * (½ / 1.5× / 2×) and the grams-based re-weigh both reduce to "pick a factor, scale everything."
 * Grams floors at 1 rather than rounding to 0 on an aggressive down-scale. */
export function scaleMealEntry<T extends ScalableMeal>(entry: T, factor: number): T {
  return {
    ...entry,
    kcal: Math.round((entry.kcal || 0) * factor),
    protein: Math.round((entry.protein || 0) * factor),
    fats: Math.round((entry.fats || 0) * factor),
    carbs: Math.round((entry.carbs || 0) * factor),
    ...(entry.grams != null ? { grams: Math.max(1, Math.round(entry.grams * factor)) } : {}),
  };
}

export function sumItems(items: MealItem[]): { kcal: number; protein: number; fats: number; carbs: number } {
  return items.reduce(
    (a, it) => ({
      kcal: a.kcal + it.kcal,
      protein: a.protein + it.protein,
      fats: a.fats + it.fats,
      carbs: a.carbs + it.carbs,
    }),
    { kcal: 0, protein: 0, fats: 0, carbs: 0 },
  );
}
