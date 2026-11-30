/**
 * Binary search for the greatest index i such that timeSec[i] ≤ t.
 * Returns -1 if t is before the first sample.
 *
 * Used by the simulation clock to select the current row without scanning.
 */
export function findIndexAtOrBefore(timeSec: Float64Array, t: number): number {
  if (timeSec.length === 0) return -1;
  if (!Number.isFinite(t)) return 0;
  const t0 = timeSec[0];
  const tN = timeSec[timeSec.length - 1];
  if (!Number.isFinite(t0) || !Number.isFinite(tN)) return 0;
  if (t < t0) return -1;
  if (t >= tN) return timeSec.length - 1;
  let lo = 0;
  let hi = timeSec.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    const tv = timeSec[mid];
    if (Number.isFinite(tv) && tv <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Linear sample interpolation between rows i and i+1 at time t.
 * Returns { i, alpha } where the interpolated value is
 *   v = series[i] * (1 - alpha) + series[i+1] * alpha
 * alpha is clamped to [0, 1].
 */
export function lerpPosition(
  timeSec: Float64Array,
  t: number,
  /** Rows further apart than this are not blended: inside such a gap the
   * last row before it holds until the next one. Default: always blend. */
  maxGapSec = Infinity,
): { i: number; alpha: number } {
  if (timeSec.length === 0) return { i: 0, alpha: 0 };
  const i = findIndexAtOrBefore(timeSec, t);
  if (i < 0) return { i: 0, alpha: 0 };
  if (i >= timeSec.length - 1) return { i: timeSec.length - 1, alpha: 0 };
  const t0 = timeSec[i];
  const t1 = timeSec[i + 1];
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 === t0) return { i, alpha: 0 };
  if (t1 - t0 > maxGapSec) return { i, alpha: 0 };
  const a = (t - t0) / (t1 - t0);
  if (!Number.isFinite(a)) return { i, alpha: 0 };
  const alpha = a < 0 ? 0 : a > 1 ? 1 : a;
  return { i, alpha: Number.isFinite(alpha) ? alpha : 0 };
}

/** Unwrap angle delta to the shortest signed difference in [-180, 180]. */
export function shortestAngleDiffDeg(a: number, b: number): number {
  let d = (b - a) % 360;
  if (d > 180) d -= 360;
  else if (d < -180) d += 360;
  return d;
}

/** Interpolate a scalar series, handling NaN gracefully by falling back to index i. */
export function sampleScalar(series: Float32Array | Float64Array, i: number, alpha: number): number {
  const a = !Number.isFinite(alpha) || alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
  if (a === 0 || i >= series.length - 1) return series[i];
  const v0 = series[i];
  const v1 = series[i + 1];
  if (!Number.isFinite(v0)) return v1;
  if (!Number.isFinite(v1)) return v0;
  return v0 * (1 - a) + v1 * a;
}

/** Interpolate angle (heading) taking the shortest path around 360°. */
export function sampleAngle(series: Float32Array, i: number, alpha: number): number {
  const a = !Number.isFinite(alpha) || alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
  if (a === 0 || i >= series.length - 1) return series[i];
  const x0 = series[i];
  const x1 = series[i + 1];
  if (!Number.isFinite(x0)) return x1;
  if (!Number.isFinite(x1)) return x0;
  return x0 + shortestAngleDiffDeg(x0, x1) * a;
}
