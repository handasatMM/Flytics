import type { FlightDebriefColumnEntry, NumericSeries } from '../../../lib/apiTypes';

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

/** Inclusive row-index bounds ([startIdx, endIdx]) every aggregation below
 * optionally restricts itself to — the personal dashboard's time-range
 * slider. `null` (the default everywhere) means the whole flight, unchanged
 * from before the slider existed. */
export type IndexRange = readonly [number, number] | null;

function inRange(i: number, range: IndexRange): boolean {
  return range === null || (i >= range[0] && i <= range[1]);
}

export function sumNumeric(col: FlightDebriefColumnEntry, range: IndexRange = null): number {
  const values = col.values as (number | null)[];
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    if (!inRange(i, range)) continue;
    const v = values[i];
    if (isFiniteNumber(v)) total += v;
  }
  return total;
}

export function average(col: FlightDebriefColumnEntry, range: IndexRange = null): number | null {
  const values = col.values as (number | null)[];
  let total = 0;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    if (!inRange(i, range)) continue;
    const v = values[i];
    if (isFiniteNumber(v)) { total += v; count++; }
  }
  return count === 0 ? null : total / count;
}

export function minValue(col: FlightDebriefColumnEntry, range: IndexRange = null): number | null {
  const values = col.values as (number | null)[];
  let best: number | null = null;
  for (let i = 0; i < values.length; i++) {
    if (!inRange(i, range)) continue;
    const v = values[i];
    if (isFiniteNumber(v) && (best === null || v < best)) best = v;
  }
  return best;
}

export function maxValue(col: FlightDebriefColumnEntry, range: IndexRange = null): number | null {
  const values = col.values as (number | null)[];
  let best: number | null = null;
  for (let i = 0; i < values.length; i++) {
    if (!inRange(i, range)) continue;
    const v = values[i];
    if (isFiniteNumber(v) && (best === null || v > best)) best = v;
  }
  return best;
}

export function lastDefined(col: FlightDebriefColumnEntry, range: IndexRange = null): number | string | null {
  const values = col.values;
  const hi = range === null ? values.length - 1 : Math.min(range[1], values.length - 1);
  const lo = range === null ? 0 : Math.max(range[0], 0);
  for (let i = hi; i >= lo; i--) {
    const v = values[i];
    if (col.kind === 'numeric' ? isFiniteNumber(v) : isNonEmptyString(v)) return v as number | string;
  }
  return null;
}

export function firstDefined(col: FlightDebriefColumnEntry, range: IndexRange = null): number | string | null {
  const values = col.values;
  const lo = range === null ? 0 : Math.max(range[0], 0);
  const hi = range === null ? values.length - 1 : Math.min(range[1], values.length - 1);
  for (let i = lo; i <= hi; i++) {
    const v = values[i];
    if (col.kind === 'numeric' ? isFiniteNumber(v) : isNonEmptyString(v)) return v as number | string;
  }
  return null;
}

/** Counts rows in `col` whose value equals `matchValue` — e.g. column
 * "link1_loss_rpt", matchValue "1" -> how many rows are exactly 1. */
export function countMatching(col: FlightDebriefColumnEntry, matchValue: string, range: IndexRange = null): number {
  if (col.kind === 'numeric') {
    const target = Number(matchValue);
    if (!Number.isFinite(target)) return 0;
    const values = col.values as (number | null)[];
    let count = 0;
    for (let i = 0; i < values.length; i++) {
      if (inRange(i, range) && isFiniteNumber(values[i]) && values[i] === target) count++;
    }
    return count;
  }
  const target = matchValue.trim();
  const values = col.values as string[];
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    if (inRange(i, range) && typeof values[i] === 'string' && values[i].trim() === target) count++;
  }
  return count;
}

/** Converts a [startSec, endSec] time range into inclusive row indices via
 * `nearestTimeIndex` on each end — the bridge between the slider (seconds)
 * and every aggregation above (row indices). */
export function rangeSecToIndexRange(timeSec: NumericSeries, rangeSec: readonly [number, number] | null): IndexRange {
  if (rangeSec === null || timeSec.length === 0) return null;
  const lo = nearestTimeIndex(timeSec, rangeSec[0]);
  const hi = nearestTimeIndex(timeSec, rangeSec[1]);
  return lo <= hi ? [lo, hi] : [hi, lo];
}

/** Index of the `timeSec` entry closest to `target` (binary search — `timeSec`
 * is always sorted ascending). Used to resolve a click on a graph or the map
 * into "which sample is this" for the personal dashboard's time-filter. */
export function nearestTimeIndex(timeSec: NumericSeries, target: number): number {
  let lo = 0;
  let hi = timeSec.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (timeSec[mid] < target) lo = mid + 1; else hi = mid;
  }
  if (lo > 0 && Math.abs(timeSec[lo - 1] - target) <= Math.abs(timeSec[lo] - target)) return lo - 1;
  return lo;
}

/** The raw value of `col` at one row index, or null for a blank/non-finite cell. */
export function valueAtIndex(col: FlightDebriefColumnEntry, index: number): number | string | null {
  const v = col.values[index];
  if (col.kind === 'numeric') return isFiniteNumber(v) ? v : null;
  return isNonEmptyString(v) ? v : null;
}
