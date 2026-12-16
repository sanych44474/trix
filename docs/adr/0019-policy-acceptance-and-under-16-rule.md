# ADR-0019: recorded privacy-policy acceptance, and the under-16 rule

- Status: accepted
- Date: 2026-12-15

## Context

`public/privacy.html` existed, but nothing recorded who accepted which version and when. Separately,
the app computed calorie-deficit targets for anyone with a fat-loss goal, whatever their age, and
listed every opted-in competitor on the public leaderboards. The owner approved two rules.

## Decision

**A. Acceptance is recorded per account and per version.**

- The version is one constant, `PRIVACY_POLICY_VERSION` in `src/domain/policy.ts`. It equals the
  "Last updated" date of `public/privacy.html`; `test/policy.test.ts` fails when they differ.
  Changing the policy in a way people should agree to again means changing both, and every account
  is asked once more.
- Migration 0110 adds `v2_accounts.policyVersion` and `policyAcceptedAt`. They live on the account
  row, so `deleteUserData` removes them with the account. The data export (Markdown and JSON,
  `features/export/exportData.ts`) includes the accepted version and time.
- `GET /api/v2/dashboard` carries `viewer.policy = { version, acceptedVersion, acceptedAt, url }`.
  The dashboard is what both apps load at start, so deciding costs no extra request.
- `POST /api/v2/policy/accept` with `{ version }` records the acceptance and answers with the new
  `policy`. Only the current version is accepted (409 otherwise), so a screen left open across a
  policy change cannot accept a text the person never saw. Repeating it changes nothing: the first
  acceptance time stays.
- Both apps show a blocking screen (short text, a link to the page, "Accept") while
  `acceptedVersion !== version`, and only for a dashboard the server just sent:
  - Mini App (`logic/policyGate.ts`): not for the cached copy alone; the accept reply is written
    into state and the cached copy, so the next offline start does not ask again.
  - Android (`account/PrivacyPolicy.kt`): `DashboardApi.policy` is fed by the dashboard load Today
    makes at start (no request of its own); the accept reply updates it.
  - No policy in the payload (an older server) never asks. A 409 reloads the dashboard. Any other
    failed accept (offline, server error) lets the person in for this session, and the next fresh
    load asks again. Nobody is locked out offline.

**B. Under 16: no calorie deficit, and off the public leaderboards.** A known profile age below 16
(`domain/ageRules.ts isUnder16`). An unknown age is no restriction.

- `noDeficitUnder16` (`domain/mealplan.ts`) raises targets below maintenance (`maintenanceCalories`,
  the formula without the goal adjustment) to maintenance, the added energy going to carbs. It is
  applied by:
  - `computeTargets`: the formula path skips the fat-loss reduction, and plan macros passed in are
    clamped. Bank plans, ready and shared programs, the profile recompute and the meal plan use it.
  - `restDayTargetsFor`: every rest day built (bank and ready programs, AI plans, the profile
    recompute) is not below maintenance either, so lighter rest days do not add up to a weekly
    deficit.
  - `planNutrition`: an AI plan's numbers, and its rest day, when no formula can pin them.
  - `shownTargets`: targets stored earlier, as the dashboard and the Fuel screen
    (`GET /api/v2/nutrition`, via `domain/trainingDays.ts dayTargets`) show them and as the recipe
    and over-target actions measure against them.
- An age edit that crosses 16 (`POST /api/v2/profile`) recomputes the stored targets and the active
  plan's, like filling a missing calorie field does.
- The adaptive-calorie job never lowers the target under 16 (`domain/adaptiveCalories.ts`); it may
  still raise it. A downward step there aims at weight loss even when it stays above maintenance.
- AI text: the plan prompt (`ai/planPrompts.ts planUser`) and the over-target tips
  (`ai/prompts.ts recoverySystem`) tell the model that an under-16 person gets no deficit.
- `computeBoards` lists under-16 competitors in `hidden`. `publicBoards` drops them from every
  global board in `/api/v2/boards` and from the weekly nudge's rank and "overtook you" name. The
  friends board (the referral circle), squads and buddies are unaffected. A boards cache written
  before this rule has no `hidden` and is treated as stale. The filter runs on the already-parsed
  profiles, so there are no extra binds.
- No trainer can type calorie targets directly; a trainer's plan for a client goes through the same
  plan builders.

## Consequences

- Who accepted which policy version, and when, is answerable from the account row and the export.
- Existing accounts are asked once after this release.
- Not covered: the stored text of the ready-made fat-loss archetype ("Preserve muscle in a calorie
  deficit") and the coach chat's prompt are unchanged; the numbers are what the rule enforces.
