// Age-based rules (docs/adr/0019-policy-acceptance-and-under-16-rule.md). Under 16: no calorie
// deficit (mealplan.ts noDeficitUnder16) and no place on the public leaderboards
// (features/gamification/boards.ts). An unknown age is no restriction. Pure.

export const MIN_AGE_UNRESTRICTED = 16;

/** True only for a known age below 16. Missing, zero or non-numeric means "unknown". */
export function isUnder16(age: unknown): boolean {
  return typeof age === "number" && Number.isFinite(age) && age > 0 && age < MIN_AGE_UNRESTRICTED;
}
