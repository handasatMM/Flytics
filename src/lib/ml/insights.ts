import { useEffect, useRef, useState } from 'react';

/**
 * Client side of the ML insights endpoints (backend/ml), shared by the
 * satcom and supernova modules. It does four things:
 *   - builds the request, with block subsampling so large flights stay well
 *     under nginx's 200 MB body limit;
 *   - attaches a flight id per row, so the backend can evaluate across
 *     flights;
 *   - runs the fetch, with request-id supersession and abort;
 *   - maps unexplained drops back to flights and original rows.
 */

export type MlFeatureImportance = { feature: string; importanceMean: number; importanceStd: number };
export type MlGroupImportance = {
  group: string;
  features: string[];
  importanceMean: number;
  importanceStd: number;
};
export type MlPdpPoint = { x: number; y: number };

export type MlInsightsResult = {
  sampleCount: number;
  /** Primary held-out R²: cross-flight when ≥2 flights were sent, otherwise blocked k-fold. */
  rSquared: number | null;
  evaluation?: 'crossFlight' | 'blocked' | null;
  rSquaredCrossFlight?: number | null;
  rSquaredCrossFlightFolds?: number[];
  rSquaredBlocked?: number | null;
  foldCount?: number;
  flightCount?: number;
  importances: MlFeatureImportance[];
  groupImportances?: MlGroupImportance[];
  partialDependence: Record<string, MlPdpPoint[]>;
  droppedFeatures?: string[];
  /** Present when the request asked for unexplained drops (`events`). */
  events?: MlRawDropEvent[];
  eventsScoredRows?: number;
};

/** One unexplained drop as the backend reports it: rows index the request arrays. */
export type MlRawDropEvent = {
  group: string;
  startRow: number;
  endRow: number;
  peakRow: number;
  rows: number;
  expected: number;
  actual: number;
  shortfall: number;
  meanShortfall: number;
};

/** Which flight and which original row each request row came from. */
export type MlRowMap = { flight: Int32Array; index: Int32Array };

export type MlSampling = { sentRows: number; totalRows: number };

export type MlInsightsState =
  | { status: 'idle' }
  | { status: 'loading'; sampling: MlSampling }
  | { status: 'error'; message: string }
  | { status: 'ready'; result: MlInsightsResult; sampling: MlSampling };

type Numeric = ArrayLike<number>;

/** One flight's aligned columns: every feature array has the target's length. */
export type MlFlightColumns = {
  features: Record<string, Numeric>;
  target: Numeric;
};

export type MlInsightsPayload = {
  features: Record<string, (number | null)[]>;
  target: (number | null)[];
  groups: number[];
  featureGroups?: Record<string, string[]>;
  circularFeatures?: Record<string, number>;
  /** Ask for unexplained drops too. `higherIsBetter`: false for latency-like signals. */
  events?: { higherIsBetter: boolean };
};

export type MlInsightsRequest = { payload: MlInsightsPayload; sampling: MlSampling; rows: MlRowMap };

/**
 * Request size cap. Each fold trains on ≤40k rows, so the cap mostly decides
 * how much of a flight gets scored for unexplained drops. 300k rows is about
 * 8 hours at 10 Hz, or 3.5 days at 1 Hz. At ~8 bytes per rounded value that's
 * ~30 MB of JSON, well under nginx's 200 MB limit. Before any cap, every row
 * was sent, and anything past ~930k rows hit that limit (HTTP 413).
 */
export const ML_MAX_ROWS = 300_000;
/** Rows per sampled block: contiguous, so the backend's time-blocked folds stay meaningful. */
export const ML_BLOCK_ROWS = 64;

/** Three decimals is far below sensor resolution for dB/deg/ft and halves the JSON size. */
function round3(v: number): number | null {
  return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null;
}

/**
 * Concatenates flights into one request and keeps whole blocks of
 * `blockRows` rows, evenly spaced through each flight, until the total fits
 * `maxRows`. The selection is deterministic: the same files always send the
 * same rows. Every flight keeps the same fraction, so short flights aren't
 * crowded out by long ones.
 */
export function buildInsightsPayload(
  flights: MlFlightColumns[],
  options: {
    featureGroups?: Record<string, string[]>;
    circularFeatures?: Record<string, number>;
    events?: { higherIsBetter: boolean };
    maxRows?: number;
    blockRows?: number;
  } = {},
): MlInsightsRequest {
  const maxRows = options.maxRows ?? ML_MAX_ROWS;
  const blockRows = Math.max(1, options.blockRows ?? ML_BLOCK_ROWS);
  const featureNames = flights.length > 0 ? Object.keys(flights[0].features) : [];

  const totalRows = flights.reduce((sum, f) => sum + f.target.length, 0);
  const fraction = totalRows > maxRows ? maxRows / totalRows : 1;

  const features: Record<string, (number | null)[]> = {};
  for (const name of featureNames) features[name] = [];
  const target: (number | null)[] = [];
  const groups: number[] = [];
  const rowIndex: number[] = [];

  flights.forEach((flight, flightIndex) => {
    const n = flight.target.length;
    const blockCount = Math.ceil(n / blockRows);
    if (blockCount === 0) return;
    // Keep `keep` blocks, centred in equal slices of the flight. Even a very
    // short flight keeps one block, so it can still be a cross-flight fold.
    const keep = fraction < 1 ? Math.min(blockCount, Math.max(1, Math.round(blockCount * fraction))) : blockCount;
    for (let j = 0; j < keep; j++) {
      const b = keep === blockCount ? j : Math.floor(((j + 0.5) * blockCount) / keep);
      const end = Math.min(n, (b + 1) * blockRows);
      for (let i = b * blockRows; i < end; i++) {
        target.push(round3(flight.target[i]));
        groups.push(flightIndex);
        rowIndex.push(i);
        for (const name of featureNames) {
          const col = flight.features[name];
          features[name].push(round3(col && i < col.length ? col[i] : NaN));
        }
      }
    }
  });

  const payload: MlInsightsPayload = { features, target, groups };
  if (options.featureGroups) payload.featureGroups = options.featureGroups;
  if (options.circularFeatures) payload.circularFeatures = options.circularFeatures;
  if (options.events) payload.events = options.events;
  return {
    payload,
    sampling: { sentRows: target.length, totalRows },
    rows: { flight: Int32Array.from(groups), index: Int32Array.from(rowIndex) },
  };
}

/** A drop resolved back to its flight and original row indices. */
export type MlDropRef = {
  flightIndex: number;
  startIdx: number;
  endIdx: number;
  peakIdx: number;
  expected: number;
  actual: number;
  shortfall: number;
  meanShortfall: number;
};

export function resolveDropEvents(result: MlInsightsResult, rows: MlRowMap): MlDropRef[] {
  const out: MlDropRef[] = [];
  for (const ev of result.events ?? []) {
    const ok = [ev.startRow, ev.endRow, ev.peakRow].every((r) => r >= 0 && r < rows.index.length);
    if (!ok) continue;
    out.push({
      flightIndex: rows.flight[ev.peakRow],
      startIdx: rows.index[ev.startRow],
      endIdx: rows.index[ev.endRow],
      peakIdx: rows.index[ev.peakRow],
      expected: ev.expected,
      actual: ev.actual,
      shortfall: ev.shortfall,
      meanShortfall: ev.meanShortfall,
    });
  }
  return out;
}

/**
 * POSTs a prepared payload to an insights endpoint. Pass `null` to stay
 * idle, e.g. while the user hasn't opted in. A newer payload supersedes an
 * in-flight request.
 */
export function useMlInsightsQuery(
  endpoint: string,
  request: { payload: MlInsightsPayload; sampling: MlSampling } | null,
): MlInsightsState {
  const [state, setState] = useState<MlInsightsState>({ status: 'idle' });
  const reqIdRef = useRef(0);

  useEffect(() => {
    if (!request || request.payload.target.length === 0) {
      setState({ status: 'idle' });
      return;
    }

    const reqId = ++reqIdRef.current;
    const controller = new AbortController();
    const { payload, sampling } = request;
    setState({ status: 'loading', sampling });

    fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) throw new Error(`ML backend returned ${res.status}`);
        return res.json() as Promise<MlInsightsResult>;
      })
      .then((result) => {
        if (reqIdRef.current !== reqId) return; // superseded by a newer request
        setState({ status: 'ready', result, sampling });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || reqIdRef.current !== reqId) return;
        setState({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      });

    return () => controller.abort();
  }, [endpoint, request]);

  return state;
}
