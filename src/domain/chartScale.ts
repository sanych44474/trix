// Axis scale for the small charts in the Mini App and Android (ADR-0021): round tick values (1, 2, 2.5
// or 5 times a power of ten) that cover the data, so a chart can label its gridlines with numbers a
// person reads at a glance instead of the raw min and max.

export interface ChartScale {
  /** Lowest tick, at or below the smallest value. */
  min: number;
  /** Highest tick, at or above the largest value. */
  max: number;
  /** Tick values from min to max, evenly spaced, at most `maxTicks` of them. */
  ticks: number[];
  /** Distance between ticks. */
  step: number;
}

const NICE = [1, 2, 2.5, 5, 10];

function niceStep(raw: number): number {
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  const m = NICE.find((n) => f <= n + 1e-9) ?? 10;
  return m * pow;
}

/** Round the float noise off a tick (0.30000000000000004 → 0.3). */
const clean = (n: number) => Number.parseFloat(n.toPrecision(12));

/**
 * Ticks for values between `lo` and `hi`. `maxTicks` (at least 2) caps how many labels the axis shows.
 * A flat series (lo === hi) gets a band of one step around the value; non-finite input gets 0..1.
 */
export function chartScale(lo: number, hi: number, maxTicks = 4): ChartScale {
  const count = Math.max(2, Math.floor(maxTicks));
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { min: 0, max: 1, ticks: [0, 1], step: 1 };
  if (lo > hi) [lo, hi] = [hi, lo];
  if (lo === hi) {
    const pad = lo === 0 ? 1 : niceStep(Math.abs(lo) / 10);
    lo -= pad;
    hi += pad;
  }
  let step = niceStep((hi - lo) / (count - 1));
  let min = Math.floor(lo / step) * step;
  let max = Math.ceil(hi / step) * step;
  // Rounding both ends outward can add a tick; widen the step until the count fits.
  while (Math.round((max - min) / step) + 1 > count) {
    step = niceStep(step * 1.01);
    min = Math.floor(lo / step) * step;
    max = Math.ceil(hi / step) * step;
  }
  const ticks: number[] = [];
  for (let v = min; v <= max + step / 2; v += step) ticks.push(clean(v));
  return { min: clean(min), max: clean(max), ticks, step: clean(step) };
}

/** Where `v` sits on the scale, 0 at min and 1 at max. */
export function scaleFraction(s: ChartScale, v: number): number {
  return s.max === s.min ? 0.5 : (v - s.min) / (s.max - s.min);
}
