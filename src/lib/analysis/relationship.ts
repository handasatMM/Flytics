/**
 * Generic X-vs-Y "relationship explorer" statistics — binned percentile bands,
 * LOWESS smoothing, Spearman rank correlation, distance correlation, a binned
 * mutual-information estimator, and a 2D density histogram.
 *
 * Every function here is a pure, DOM-free kernel operating on plain numeric
 * series so it can run identically on the main thread or inside a Web Worker
 * (see `workers/relationshipAnalysis.worker.ts`).
 */

import { type NumericSeries, percentile, pearson } from './stats';

export type BinPercentileStat = {
  binStart: number;
  binEnd: number;
  binCenter: number;
  n: number;
  mean: number;
  median: number;
  p10: number;
  p90: number;
};

/** Equal-width bins over x in [min, max]; per bin mean/median/p10/p90 of y. */
export function binnedPercentileStats(
  x: NumericSeries,
  y: NumericSeries,
  opts: { min: number; max: number; binCount: number },
): BinPercentileStat[] {
  const { min, max, binCount } = opts;
  const width = (max - min) / binCount || 1;
  const buckets: number[][] = Array.from({ length: binCount }, () => []);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const xv = x[i], yv = y[i];
    if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
    if (xv < min || xv > max) continue;
    let bi = Math.floor((xv - min) / width);
    if (bi >= binCount) bi = binCount - 1;
    if (bi < 0) bi = 0;
    buckets[bi].push(yv);
  }
  return buckets.map((vals, i) => {
    const binStart = min + i * width;
    const binEnd = binStart + width;
    const binCenter = binStart + width / 2;
    if (vals.length === 0) {
      return { binStart, binEnd, binCenter, n: 0, mean: NaN, median: NaN, p10: NaN, p90: NaN };
    }
    vals.sort((a, b) => a - b);
    let sum = 0;
    for (const v of vals) sum += v;
    return {
      binStart, binEnd, binCenter,
      n: vals.length,
      mean: sum / vals.length,
      median: percentile(vals, 0.5),
      p10: percentile(vals, 0.1),
      p90: percentile(vals, 0.9),
    };
  });
}

/** Rank transform with average ranks for ties (1-indexed). */
function rankTransform(values: number[]): number[] {
  const n = values.length;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => values[a] - values[b]);
  const ranks = new Array<number>(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && values[order[j + 1]] === values[order[i]]) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[order[k]] = avgRank;
    i = j + 1;
  }
  return ranks;
}

/** Spearman's rank correlation: Pearson computed on rank-transformed values. */
export function spearman(x: NumericSeries, y: NumericSeries): number {
  const n = Math.min(x.length, y.length);
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = x[i], b = y[i];
    if (Number.isFinite(a) && Number.isFinite(b)) { xs.push(a); ys.push(b); }
  }
  if (xs.length < 2) return NaN;
  return pearson(rankTransform(xs), rankTransform(ys));
}

/** LOWESS (locally weighted linear regression) — O(n²), meant for small n (e.g. bin centers). */
export function lowess(x: number[], y: number[], bandwidth = 0.35): [number, number][] {
  const n = x.length;
  if (n === 0) return [];
  if (n < 3) return x.map((xi, i) => [xi, y[i]]);
  const k = Math.max(2, Math.round(bandwidth * n));
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const xi = x[i];
    const dists = x.map((xj) => Math.abs(xj - xi));
    const sortedDists = [...dists].sort((a, b) => a - b);
    const h = sortedDists[Math.min(k - 1, n - 1)] || 1e-9;
    let sw = 0, swx = 0, swy = 0, swxx = 0, swxy = 0;
    for (let j = 0; j < n; j++) {
      const d = dists[j] / h;
      if (d >= 1) continue;
      const w = Math.pow(1 - Math.pow(d, 3), 3); // tricube weight
      sw += w; swx += w * x[j]; swy += w * y[j]; swxx += w * x[j] * x[j]; swxy += w * x[j] * y[j];
    }
    const denom = sw * swxx - swx * swx;
    let yhat: number;
    if (sw <= 0) yhat = y[i];
    else if (Math.abs(denom) < 1e-9) yhat = swy / sw;
    else {
      const slope = (sw * swxy - swx * swy) / denom;
      const intercept = (swy - slope * swx) / sw;
      yhat = slope * xi + intercept;
    }
    out.push([xi, yhat]);
  }
  return out;
}

function mulberry32(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Stratified subsample: splits the valid-pair sequence into `target` equal
 * chunks (in original order) and draws one random element per chunk. Keeps
 * coverage across the whole recording instead of clustering in one region,
 * and stays deterministic across re-renders for the same input length.
 */
export function stratifiedSamplePair(
  x: NumericSeries, y: NumericSeries, target: number,
): { x: Float64Array; y: Float64Array } {
  const n = Math.min(x.length, y.length);
  const validIdx: number[] = [];
  for (let i = 0; i < n; i++) if (Number.isFinite(x[i]) && Number.isFinite(y[i])) validIdx.push(i);
  if (validIdx.length <= target) {
    const ox = new Float64Array(validIdx.length), oy = new Float64Array(validIdx.length);
    validIdx.forEach((idx, k) => { ox[k] = x[idx]; oy[k] = y[idx]; });
    return { x: ox, y: oy };
  }
  const rand = mulberry32(0xc0ffee ^ validIdx.length);
  const chunk = validIdx.length / target;
  const ox = new Float64Array(target), oy = new Float64Array(target);
  for (let k = 0; k < target; k++) {
    const lo = Math.floor(k * chunk), hi = Math.floor((k + 1) * chunk);
    const pick = lo + Math.floor(rand() * Math.max(1, hi - lo));
    const idx = validIdx[Math.min(pick, validIdx.length - 1)];
    ox[k] = x[idx]; oy[k] = y[idx];
  }
  return { x: ox, y: oy };
}

/**
 * Distance correlation (Székely et al.) on a stratified sample. Uses the
 * row/column-mean double-centering identity so memory stays O(n) instead of
 * materializing the full n×n centered distance matrices.
 */
export function distanceCorrelation(x: NumericSeries, y: NumericSeries, sampleSize = 2500): number {
  const { x: sx, y: sy } = stratifiedSamplePair(x, y, sampleSize);
  const n = sx.length;
  if (n < 4) return NaN;

  const aRowMean = new Float64Array(n);
  const bRowMean = new Float64Array(n);
  let aGrand = 0, bGrand = 0;
  for (let i = 0; i < n; i++) {
    let ar = 0, br = 0;
    for (let j = 0; j < n; j++) {
      ar += Math.abs(sx[i] - sx[j]);
      br += Math.abs(sy[i] - sy[j]);
    }
    aRowMean[i] = ar / n;
    bRowMean[i] = br / n;
    aGrand += ar;
    bGrand += br;
  }
  aGrand /= n * n;
  bGrand /= n * n;

  let sumAB = 0, sumAA = 0, sumBB = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const Aij = Math.abs(sx[i] - sx[j]) - aRowMean[i] - aRowMean[j] + aGrand;
      const Bij = Math.abs(sy[i] - sy[j]) - bRowMean[i] - bRowMean[j] + bGrand;
      sumAB += Aij * Bij;
      sumAA += Aij * Aij;
      sumBB += Bij * Bij;
    }
  }
  const dCov2 = sumAB / (n * n);
  const dVarX2 = sumAA / (n * n);
  const dVarY2 = sumBB / (n * n);
  const denom = Math.sqrt(dVarX2 * dVarY2);
  if (!(denom > 0)) return 0;
  return Math.sqrt(Math.max(0, dCov2 / denom));
}

/** Binned 2D histogram mutual-information estimator, in bits. O(n), no sampling needed. */
export function mutualInformationBinned(
  x: NumericSeries, y: NumericSeries, binsX = 20, binsY = 20,
): number {
  const n = Math.min(x.length, y.length);
  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const xv = x[i], yv = y[i];
    if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
    if (xv < xMin) xMin = xv;
    if (xv > xMax) xMax = xv;
    if (yv < yMin) yMin = yv;
    if (yv > yMax) yMax = yv;
  }
  if (!(xMax > xMin) || !(yMax > yMin)) return NaN;

  const hist = new Float64Array(binsX * binsY);
  const hx = new Float64Array(binsX);
  const hy = new Float64Array(binsY);
  const xw = (xMax - xMin) / binsX;
  const yw = (yMax - yMin) / binsY;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const xv = x[i], yv = y[i];
    if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
    let bx = Math.floor((xv - xMin) / xw); if (bx >= binsX) bx = binsX - 1; if (bx < 0) bx = 0;
    let by = Math.floor((yv - yMin) / yw); if (by >= binsY) by = binsY - 1; if (by < 0) by = 0;
    hist[bx * binsY + by]++; hx[bx]++; hy[by]++; total++;
  }
  if (total === 0) return NaN;

  let mi = 0;
  for (let bx = 0; bx < binsX; bx++) {
    for (let by = 0; by < binsY; by++) {
      const pxy = hist[bx * binsY + by] / total;
      if (pxy <= 0) continue;
      const px = hx[bx] / total, py = hy[by] / total;
      mi += pxy * Math.log2(pxy / (px * py));
    }
  }
  return Math.max(0, mi);
}

