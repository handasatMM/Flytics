/// <reference lib="webworker" />
import { pearson } from '../lib/analysis/stats';
import {
  binnedPercentileStats, distanceCorrelation, lowess,
  mutualInformationBinned, spearman,
} from '../lib/analysis/relationship';

export type RelationshipRequest = {
  reqId: number;
  x: Float64Array;
  y: Float64Array;
  binCount: number;
};

export type RelationshipResult = {
  reqId: number;
  n: number;
  pearsonR: number;
  spearmanR: number;
  dCor: number;
  miBits: number;
  xMin: number; xMax: number;
  binLabels: number[];
  binN: number[];
  mean: (number | null)[];
  median: (number | null)[];
  p10: (number | null)[];
  p90: (number | null)[];
  lowessByBin: (number | null)[];
};

const w = self as DedicatedWorkerGlobalScope;

w.onmessage = (e: MessageEvent<RelationshipRequest>) => {
  const { reqId, x, y, binCount } = e.data;
  const n = Math.min(x.length, y.length);

  let xMin = Infinity, xMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = x[i];
    if (Number.isFinite(v)) { if (v < xMin) xMin = v; if (v > xMax) xMax = v; }
  }
  if (!(xMax > xMin)) { xMin = 0; xMax = 1; }

  const bins = binnedPercentileStats(x, y, { min: xMin, max: xMax, binCount });

  const nonEmptyX: number[] = [];
  const nonEmptyMean: number[] = [];
  const nonEmptyIdx: number[] = [];
  bins.forEach((b, i) => {
    if (b.n > 0 && Number.isFinite(b.mean)) {
      nonEmptyX.push(b.binCenter);
      nonEmptyMean.push(b.mean);
      nonEmptyIdx.push(i);
    }
  });
  const lowessCurve = lowess(nonEmptyX, nonEmptyMean, 0.35);
  const lowessByBin: (number | null)[] = new Array(binCount).fill(null);
  lowessCurve.forEach(([, yhat], k) => { lowessByBin[nonEmptyIdx[k]] = yhat; });

  const result: RelationshipResult = {
    reqId,
    n,
    pearsonR: pearson(x, y),
    spearmanR: spearman(x, y),
    dCor: distanceCorrelation(x, y, 2500),
    miBits: mutualInformationBinned(x, y, 20, 20),
    xMin, xMax,
    binLabels: bins.map((b) => b.binCenter),
    binN: bins.map((b) => b.n),
    mean: bins.map((b) => (b.n > 0 ? b.mean : null)),
    median: bins.map((b) => (b.n > 0 ? b.median : null)),
    p10: bins.map((b) => (b.n > 0 ? b.p10 : null)),
    p90: bins.map((b) => (b.n > 0 ? b.p90 : null)),
    lowessByBin,
  };

  w.postMessage(result);
};
