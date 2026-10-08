import type { NumericSeries } from '../../../flightdebrief/lib/apiTypes';

/**
 * One-pass reductions over a typed array, skipping non-finite samples.
 *
 * `lib/analysis/stats.ts`'s `summary()` does more than this — it also returns
 * p05/p50/p95, and to get them it copies every finite value into a plain array
 * and sorts it. Over ~50 columns of 700,000 rows that is fifty 700k-element
 * allocations and fifty sorts, for percentiles none of the סהרון tabs display.
 * These kernels exist for that reason only; where a percentile IS wanted,
 * `summary()` remains the right call.
 */

export type Extent = { n: number; min: number; max: number; mean: number };

export const EMPTY_EXTENT: Extent = { n: 0, min: NaN, max: NaN, mean: NaN };

export function extent(values: NumericSeries | undefined): Extent {
  if (!values || values.length === 0) return EMPTY_EXTENT;
  let n = 0;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) continue;
    n++;
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (n === 0) return EMPTY_EXTENT;
  return { n, min, max, mean: sum / n };
}

/** Mean of the finite samples, or NaN when there are none. */
export function mean(values: NumericSeries | undefined): number {
  return extent(values).mean;
}

/** First finite value, or NaN. */
export function firstFinite(values: NumericSeries | undefined): number {
  if (!values) return NaN;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (Number.isFinite(v)) return v;
  }
  return NaN;
}

/** Last finite value, or NaN. */
export function lastFinite(values: NumericSeries | undefined): number {
  if (!values) return NaN;
  for (let i = values.length - 1; i >= 0; i--) {
    const v = values[i]!;
    if (Number.isFinite(v)) return v;
  }
  return NaN;
}

/** Index of the maximum finite value, or -1. */
export function argMax(values: NumericSeries | undefined): number {
  if (!values) return -1;
  let best = -1;
  let bestValue = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (Number.isFinite(v) && v > bestValue) { bestValue = v; best = i; }
  }
  return best;
}

/**
 * Trapezoid integral of `values` against `timeSec`, in value-units x seconds.
 *
 * Integrates between consecutive FINITE samples rather than adjacent indices,
 * because telemetry columns here are routinely sparse — a column that only
 * reports when its value changes has a reading every few rows, and pairing
 * adjacent indices would find almost no pair where both samples exist and
 * return nothing at all for a column that is perfectly well populated.
 *
 * A gap longer than `maxStepSec` is still skipped: bridging a 40-minute hole
 * between sorties would invent fuel burn that never happened. That is also
 * what stops this from quietly interpolating across a genuine data outage.
 */
export function integrate(
  values: NumericSeries | undefined,
  timeSec: NumericSeries,
  maxStepSec = 60,
): number {
  if (!values || values.length < 2) return NaN;
  const n = Math.min(values.length, timeSec.length);
  let total = 0;
  let contributed = false;
  let previousValue = NaN;
  let previousTime = NaN;

  for (let i = 0; i < n; i++) {
    const v = values[i]!;
    const t = timeSec[i]!;
    if (!Number.isFinite(v) || !Number.isFinite(t)) continue;
    if (Number.isFinite(previousValue)) {
      const dt = t - previousTime;
      if (dt > 0 && dt <= maxStepSec) {
        total += ((previousValue + v) / 2) * dt;
        contributed = true;
      }
    }
    previousValue = v;
    previousTime = t;
  }
  return contributed ? total : NaN;
}

/**
 * Smooths a series with a centred moving average of `window` samples, skipping
 * non-finite inputs. Used before deriving climb/descent phases: the raw climb
 * rate of a telemetry feed flips sign constantly, which would otherwise shred
 * the flight into thousands of one-sample "phases".
 */
export function movingAverage(
  values: NumericSeries,
  window: number,
): Float32Array {
  const n = values.length;
  const out = new Float32Array(n);
  if (n === 0) return out;
  const half = Math.max(1, Math.floor(window / 2));

  // Running sum over the finite samples in the window, so cost is O(n) rather
  // than O(n * window).
  let sum = 0;
  let count = 0;
  const add = (i: number) => {
    const v = values[i]!;
    if (Number.isFinite(v)) { sum += v; count++; }
  };
  const remove = (i: number) => {
    const v = values[i]!;
    if (Number.isFinite(v)) { sum -= v; count--; }
  };

  for (let i = 0; i < Math.min(half + 1, n); i++) add(i);
  for (let i = 0; i < n; i++) {
    out[i] = count > 0 ? sum / count : NaN;
    const incoming = i + half + 1;
    const outgoing = i - half;
    if (incoming < n) add(incoming);
    if (outgoing >= 0) remove(outgoing);
  }
  return out;
}

/** Shortest signed difference between two headings, in degrees, in (-180, 180]. */
export function shortestAngleDiffDeg(a: number, b: number): number {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}
