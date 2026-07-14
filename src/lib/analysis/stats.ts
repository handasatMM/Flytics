/**
 * Pure statistics kernels for cross-flight analysis.
 *
 * All functions operate on TypedArrays (or plain number arrays) and skip
 * non-finite values (NaN / ±Infinity) — which are common in telemetry files
 * when a column is missing or a sample is out-of-range.
 *
 * These functions are deliberately free of DOM / chart dependencies so they can
 * be unit-tested and re-used from any UI surface (dialog, modal, exports).
 */

export type NumericSeries = Float32Array | Float64Array | number[];

/** One-pass Welford-style mean / variance, plus min/max and finite count. */
export function summary(values: NumericSeries): {
  n: number;
  mean: number;
  std: number;
  min: number;
  max: number;
  p05: number;
  p50: number;
  p95: number;
} {
  let n = 0;
  let mean = 0;
  let m2 = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    n++;
    const delta = v - mean;
    mean += delta / n;
    m2 += delta * (v - mean);
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const std = n > 1 ? Math.sqrt(m2 / (n - 1)) : NaN;

  // Percentiles: copy finite values into a small array and sort.
  // Keeps the hot path allocation-free when n == 0.
  const finite: number[] = [];
  if (n > 0) {
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (Number.isFinite(v)) finite.push(v);
    }
    finite.sort((a, b) => a - b);
  }
  return {
    n,
    mean: n ? mean : NaN,
    std,
    min: n ? min : NaN,
    max: n ? max : NaN,
    p05: percentile(finite, 0.05),
    p50: percentile(finite, 0.5),
    p95: percentile(finite, 0.95),
  };
}

export function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  if (sorted.length === 1) return sorted[0];
  const idx = q * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const t = idx - lo;
  return sorted[lo] * (1 - t) + sorted[hi] * t;
}

/**
 * Pearson correlation between paired series. Pairs with a non-finite value on
 * either side are skipped. Returns NaN if fewer than 2 valid pairs or zero
 * variance.
 */
export function pearson(x: NumericSeries, y: NumericSeries): number {
  const n = Math.min(x.length, y.length);
  let sumX = 0, sumY = 0, cnt = 0;
  for (let i = 0; i < n; i++) {
    const xv = x[i], yv = y[i];
    if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
    sumX += xv; sumY += yv; cnt++;
  }
  if (cnt < 2) return NaN;
  const mx = sumX / cnt;
  const my = sumY / cnt;
  let num = 0, dx2 = 0, dy2 = 0;
  for (let i = 0; i < n; i++) {
    const xv = x[i], yv = y[i];
    if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
    const a = xv - mx, b = yv - my;
    num += a * b;
    dx2 += a * a;
    dy2 += b * b;
  }
  if (dx2 === 0 || dy2 === 0) return NaN;
  return num / Math.sqrt(dx2 * dy2);
}

/**
 * Ordinary-least-squares linear regression y = slope * x + intercept.
 * Returns r² (coefficient of determination) alongside the fit and the input
 * domain so a fit line can be plotted without re-scanning the data.
 */
export function linearRegression(x: NumericSeries, y: NumericSeries): {
  slope: number;
  intercept: number;
  r2: number;
  n: number;
  xMin: number;
  xMax: number;
} {
  const n = Math.min(x.length, y.length);
  let sumX = 0, sumY = 0, cnt = 0;
  let xMin = Infinity, xMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const xv = x[i], yv = y[i];
    if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
    sumX += xv; sumY += yv; cnt++;
    if (xv < xMin) xMin = xv;
    if (xv > xMax) xMax = xv;
  }
  if (cnt < 2) return { slope: NaN, intercept: NaN, r2: NaN, n: cnt, xMin: NaN, xMax: NaN };
  const mx = sumX / cnt;
  const my = sumY / cnt;
  let num = 0, dx2 = 0, dy2 = 0;
  for (let i = 0; i < n; i++) {
    const xv = x[i], yv = y[i];
    if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
    const a = xv - mx, b = yv - my;
    num += a * b;
    dx2 += a * a;
    dy2 += b * b;
  }
  if (dx2 === 0) return { slope: NaN, intercept: NaN, r2: NaN, n: cnt, xMin, xMax };
  const slope = num / dx2;
  const intercept = my - slope * mx;
  const r2 = dy2 === 0 ? NaN : (num * num) / (dx2 * dy2);
  return { slope, intercept, r2, n: cnt, xMin, xMax };
}

export type BinStat = {
  binStart: number;
  binEnd: number;
  binCenter: number;
  n: number;
  mean: number;
  std: number;
  se: number;           // standard error of the mean (std / sqrt(n))
  ci95: number;         // half-width of the 95% confidence interval (1.96 * se)
};

/**
 * Aggregate y-values into bins over x, with equal-width bins between [min, max].
 * Useful for "does the response saturate?" questions (e.g. Es/No vs roll angle).
 *
 * Values outside [min, max] are ignored; that's usually what you want for
 * analyses like "what's the optimal roll angle?" where extreme tails are
 * dominated by a handful of samples.
 */
export function binnedAggregate(
  x: NumericSeries,
  y: NumericSeries,
  opts: { min: number; max: number; binCount: number },
): BinStat[] {
  const { min, max, binCount } = opts;
  const width = (max - min) / binCount;
  const sums = new Float64Array(binCount);
  const sumSq = new Float64Array(binCount);
  const counts = new Int32Array(binCount);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const xv = x[i], yv = y[i];
    if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
    if (xv < min || xv >= max) continue;
    const idx = Math.min(binCount - 1, Math.floor((xv - min) / width));
    sums[idx] += yv;
    sumSq[idx] += yv * yv;
    counts[idx]++;
  }
  const out: BinStat[] = [];
  for (let b = 0; b < binCount; b++) {
    const c = counts[b];
    const mean = c > 0 ? sums[b] / c : NaN;
    const variance = c > 1 ? Math.max(0, (sumSq[b] - (sums[b] * sums[b]) / c) / (c - 1)) : NaN;
    const std = Number.isFinite(variance) ? Math.sqrt(variance) : NaN;
    const se = c > 0 && Number.isFinite(std) ? std / Math.sqrt(c) : NaN;
    out.push({
      binStart: min + b * width,
      binEnd: min + (b + 1) * width,
      binCenter: min + (b + 0.5) * width,
      n: c,
      mean,
      std,
      se,
      ci95: Number.isFinite(se) ? 1.96 * se : NaN,
    });
  }
  return out;
}

/**
 * Find the bin with the highest mean response ("peak"), plus the symmetric
 * 3 dB drop-off neighborhood (where mean is still ≥ peak - 3 dB). This mirrors
 * RF link-budget conventions: the "useful" operating region is typically the
 * span where the signal is within ~3 dB of the best observed case.
 *
 * Bins with fewer than `minSamples` are ignored for robustness — otherwise a
 * single outlier sample can masquerade as the peak.
 */
export function findPeak(bins: BinStat[], minSamples = 20): {
  peak: BinStat | null;
  leftEdge: number | null;
  rightEdge: number | null;
  dropDb: number;
} {
  const eligible = bins.filter((b) => b.n >= minSamples && Number.isFinite(b.mean));
  if (eligible.length === 0) return { peak: null, leftEdge: null, rightEdge: null, dropDb: 3 };
  let peakIdx = 0;
  for (let i = 1; i < eligible.length; i++) {
    if (eligible[i].mean > eligible[peakIdx].mean) peakIdx = i;
  }
  const peak = eligible[peakIdx];
  const threshold = peak.mean - 3;

  // Walk outward from the peak in the original (eligible) array, which is
  // already sorted by binCenter thanks to how binnedAggregate builds them.
  let left = peakIdx;
  while (left > 0 && eligible[left - 1].mean >= threshold) left--;
  let right = peakIdx;
  while (right < eligible.length - 1 && eligible[right + 1].mean >= threshold) right++;
  return {
    peak,
    leftEdge: eligible[left].binStart,
    rightEdge: eligible[right].binEnd,
    dropDb: 3,
  };
}

/**
 * Concatenate parallel typed-array slices from many sources into a single
 * Float64Array. Used when a cross-fleet analysis needs to treat samples from
 * every aircraft as one population.
 */
export function concatFinite(parts: NumericSeries[]): Float64Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Float64Array(total);
  let w = 0;
  for (const p of parts) {
    for (let i = 0; i < p.length; i++) out[w++] = p[i];
  }
  return out;
}
