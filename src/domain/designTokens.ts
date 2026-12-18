// The design tokens both apps are drawn with: one dark-lime brand (ADR-0021). The Mini App reads them as
// CSS custom properties (apps/mini-app/src/tokens.css) and the Android app as Kotlin constants
// (mobile/.../ui/theme/TokensGenerated.kt); scripts/gen-design-tokens.mjs writes both from this file, and
// test/design-tokens.test.ts fails while either is stale or a text colour drops below WCAG contrast.
// Edit colours here only.

export interface Palette {
  bg: string;
  surface: string;
  surface2: string;
  line: string;
  text: string;
  muted: string;
  iconMuted: string;
  accent: string;
  /** The accent as TEXT on bg/surface (can differ from the fill colour). */
  accentInk: string;
  /** A faint accent wash for selected rows and bands. */
  accentSoft: string;
  onAccent: string;
  /** Accent container roles (Material primaryContainer): selected chips, tonal buttons. */
  accentContainer: string;
  onAccentContainer: string;
  good: string;
  goodInk: string;
  onGood: string;
  warn: string;
  warnInk: string;
  bad: string;
  badInk: string;
  track: string;
  /** Chart series, in order. */
  chart: [string, string, string, string];
}

/** The default: near-black ground, electric-lime accent. */
export const DARK: Palette = {
  bg: "#0B0D11",
  surface: "#171B22",
  surface2: "#1F242D",
  line: "#2A303B",
  text: "#F3F5F8",
  muted: "#9FA6B1",
  iconMuted: "#7E8794",
  accent: "#A8FF46",
  accentInk: "#A8FF46",
  accentSoft: "rgba(168,255,70,0.14)",
  onAccent: "#0B0D11",
  accentContainer: "#4D7A10",
  onAccentContainer: "#F3F5F8",
  good: "#55D38B",
  goodInk: "#55D38B",
  onGood: "#0B0D11",
  warn: "#FFC857",
  warnInk: "#FFC857",
  bad: "#FF8989",
  badInk: "#FF8989",
  track: "#2A303B",
  chart: ["#A8FF46", "#4CC9F0", "#FFC857", "#FF8989"],
};

/** Light, for those who choose it: the same brand with a deep lime that reads on white. */
export const LIGHT: Palette = {
  bg: "#F7F8FA",
  surface: "#FFFFFF",
  surface2: "#EEF1F4",
  line: "#DCE1E7",
  text: "#0B0D11",
  muted: "#545B66",
  iconMuted: "#6B7380",
  accent: "#4D7A10",
  accentInk: "#3F6610",
  accentSoft: "rgba(77,122,16,0.12)",
  onAccent: "#FFFFFF",
  accentContainer: "#DDF8B9",
  onAccentContainer: "#1C2A06",
  good: "#1E7F46",
  goodInk: "#18703D",
  onGood: "#FFFFFF",
  warn: "#B07800",
  warnInk: "#8A5D00",
  bad: "#C62828",
  badInk: "#B3261E",
  track: "#E3E7EC",
  chart: ["#4D7A10", "#0077A8", "#B07800", "#C62828"],
};

/** High contrast (opt-in): white ground, near-black text, a dark red accent. */
export const CONTRAST: Palette = {
  bg: "#FFFFFF",
  surface: "#FFFFFF",
  surface2: "#EEF1F5",
  line: "#767F8C",
  text: "#0B0D11",
  muted: "#3D4654",
  iconMuted: "#3D4654",
  accent: "#7A1500",
  accentInk: "#7A1500",
  accentSoft: "rgba(122,21,0,0.10)",
  onAccent: "#FFFFFF",
  accentContainer: "#FFDAD2",
  onAccentContainer: "#0B0D11",
  good: "#0B5D2E",
  goodInk: "#0B5D2E",
  onGood: "#FFFFFF",
  warn: "#6B4500",
  warnInk: "#6B4500",
  bad: "#880000",
  badInk: "#880000",
  track: "#C9CED6",
  chart: ["#7A1500", "#00507A", "#6B4500", "#0B0D11"],
};

/** Accent alternatives the person can pick; each overrides the accent roles of the dark or light palette. */
export interface AccentRoles { accent: string; accentInk: string; accentSoft: string; onAccent: string; accentContainer: string; onAccentContainer: string }
export const ACCENTS: Record<"red" | "blue" | "violet", { dark: AccentRoles; light: AccentRoles }> = {
  red: {
    dark: { accent: "#FF5F3D", accentInk: "#FF8A6E", accentSoft: "rgba(255,95,61,0.14)", onAccent: "#0B0D11", accentContainer: "#5C1F12", onAccentContainer: "#F3F5F8" },
    light: { accent: "#C02C04", accentInk: "#A82604", accentSoft: "rgba(192,44,4,0.10)", onAccent: "#FFFFFF", accentContainer: "#FFDDD4", onAccentContainer: "#3A0B00" },
  },
  blue: {
    dark: { accent: "#65D6FF", accentInk: "#65D6FF", accentSoft: "rgba(101,214,255,0.14)", onAccent: "#0B0D11", accentContainer: "#16465E", onAccentContainer: "#EAF7FF" },
    light: { accent: "#005A7D", accentInk: "#005A7D", accentSoft: "rgba(0,90,125,0.10)", onAccent: "#FFFFFF", accentContainer: "#CBEAFF", onAccentContainer: "#001E2B" },
  },
  violet: {
    dark: { accent: "#D0BCFF", accentInk: "#D0BCFF", accentSoft: "rgba(208,188,255,0.14)", onAccent: "#0B0D11", accentContainer: "#4B3E70", onAccentContainer: "#F3F5F8" },
    light: { accent: "#6750A4", accentInk: "#6750A4", accentSoft: "rgba(103,80,164,0.10)", onAccent: "#FFFFFF", accentContainer: "#EADDFF", onAccentContainer: "#21005D" },
  },
};

/** Spacing scale in px / dp. */
export const SPACE = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 24, 6: 32 } as const;
/** Corner radii in px / dp. */
export const RADIUS = { sm: 8, md: 12, lg: 16, pill: 999 } as const;
/** Type scale in px / sp. Nothing smaller than xs is used for text. */
export const FONT = { xs: 11, sm: 13, md: 15, lg: 17, xl: 22, xxl: 28 } as const;
/** Motion durations in ms. */
export const DURATION = { fast: 140, base: 220, slow: 420 } as const;

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** WCAG contrast ratio of two #rrggbb colours (1..21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
