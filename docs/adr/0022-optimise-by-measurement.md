# ADR-0022: optimise by measurement; budgets live in tests; the stack stays

- Status: accepted
- Date: 2026-12-30
- Related: [ADR-0010](0010-layering.md) (layering), [ADR-0021](0021-dark-lime-design-tokens.md)

## Context

The owner asked for a "full refactor and optimisation of the whole project, with new frameworks".
Measured first, the project did not show the problems that would justify a rewrite:

- The Mini App is Preact (aliased over React), split into 36 lazily loaded chunks, and its largest source
  file is 778 lines. Layers are enforced by `test/architecture.test.ts`.
- One dashboard load sends 11 round-trips and 18 statements to D1, every read uses an index.
- Replacing a framework would cost months and the test suite, and nothing measured says the current one is slow.

What the measurement did show: what the phone downloads before the first screen is 67.8 KB gzip of
JavaScript (the entry 28 KB, the Ukrainian string catalogue 26 KB, Preact and small helpers 14 KB) plus
14.8 KB of CSS. That is the number to push down, and nothing guarded it.

## Decision

- **Optimise only what a number says is slow**, and show the number before and after in the PR.
- **Budgets are tests, not intentions:**
  - `apps/mini-app/size-budget.json` caps the startup JS, the startup CSS and the biggest lazy chunk
    (gzip); CI runs `npm run measure:webapp -- --check` after the build.
  - `test/vitest/query-budget.test.ts` caps the D1 round-trips and statements of a dashboard load and
    fails on any full table scan in it (`EXPLAIN QUERY PLAN` on the real queries).
  - A change that needs more raises the number in the same PR, where a reviewer sees it.
- **The framework stack stays** (Workers, D1, grammY, Preact, Compose Multiplatform) unless a measurement
  names it as the cause. A new dependency needs the owner's yes and a measured gain.
- **Android** gets no performance work that cannot be measured in CI. A baseline profile needs a device
  run and is done only when the owner can run it.

## Consequences

- Growth of the startup download or of the dashboard's queries is visible in review.
- Lowering a budget after an optimisation locks the gain in.
- The ceilings sit a few percent above today's values, so they fail on real growth, not on noise.
