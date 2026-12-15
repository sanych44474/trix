// "Last: 60 kg × 8" under each set row of the logger: what the athlete did in that set of the
// previous session, shown without tapping "Repeat last". It reads `exercise.last` from
// /workout/today (the same sets "Repeat last" copies in), never the prefill. Pure;
// test/mini-app-last-set.test.ts.
import type { LoggerExercise } from "./logger";

export type LastSetUnits = { kg: string; sec: string; m: string; bw: string };
type PastSet = NonNullable<LoggerExercise["last"]>[number];

const num = (n: number, lang: string) => {
  const s = String(Math.round(n * 100) / 100);
  return lang === "uk" ? s.replace(".", ",") : s;
};

/** One past set as text, or null when the measured field was not logged. */
export function formatLastSet(set: PastSet, metric: LoggerExercise["metric"], units: LastSetUnits, lang: string): string | null {
  const load = set.w > 0 ? `${num(set.w, lang)} ${units.kg}` : "";
  if (metric === "time" || metric === "distance") {
    const value = metric === "time" ? set.sec : set.m;
    if (!(value > 0)) return null;
    const main = `${num(value, lang)} ${metric === "time" ? units.sec : units.m}`;
    return load ? `${load} · ${main}` : main;
  }
  if (!(set.r > 0)) return null;
  return `${load || units.bw} × ${num(set.r, lang)}`;
}

/** The hint for each of today's rows: the same set of the last session, null where there is none. */
export function lastSetHints(exercise: LoggerExercise, rows: number, units: LastSetUnits, lang: string): Array<string | null> {
  const last = exercise.last ?? [];
  return Array.from({ length: rows }, (_, i) => (last[i] ? formatLastSet(last[i], exercise.metric, units, lang) : null));
}
