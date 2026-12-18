# ADR-0021: one dark-lime brand, drawn from shared design tokens

Status: accepted, 2026-12-18

## Context

The Mini App and the Android app looked like two products:

- **The Mini App** opened light by default ("training journal": cream ground, pine green and lime), and
  `styles.css` still carried three older palettes (orange, journal, red) layered with overrides.
- **Android** opened by the device scheme, used a near-black ground with an electric-lime accent and
  Roboto, and kept its colours as hand-written constants in `Theme.kt`.
- **No single source:** colours, radii and type sizes were literals spread over both trees, so a change in
  one app never reached the other, and nothing checked text contrast.

The owner chose the Android look for both apps.

## Decision

- **One source of tokens.** `src/domain/designTokens.ts` holds the palettes (dark, light, high contrast),
  the alternative accents (red, blue, violet) and the spacing, radius, type and duration scales.
- **Generated outputs.** `npm run gen:design-tokens` writes `apps/mini-app/src/tokens.css` and
  `mobile/.../ui/theme/TokensGenerated.kt`. Neither is edited by hand. `test/design-tokens.test.ts`
  fails when they are stale and checks WCAG contrast (text at least 4.5:1, icons at least 3:1) in every
  palette and accent.
- **Dark is the default in both apps**, whatever the device or Telegram says. Light, and "follow
  Telegram" (Mini App) or "follow the device" (Android), are choices in the settings. High contrast
  still wins over all of them.
- **Inter in both apps.** Android bundles Inter Regular, SemiBold and Bold (SIL Open Font License,
  `mobile/third_party/inter/OFL.txt`) instead of Roboto.
- **Flat surfaces.** The neumorphic shadows of the set logger are gone: fields sit on `--surface-2`
  with a hairline edge, focus is a lime ring and a done set is a lime fill.
- **No background animation.** An animated athlete figure was tried and dropped by the owner.

## Consequences

- A colour or radius changes in one file and reaches both apps on the next generate; the tests catch a
  forgotten generate and an unreadable colour.
- Existing Mini App users who had picked the old light look open dark once; their accent choice stays.
- Android needs a new APK for the theme to reach testers.
