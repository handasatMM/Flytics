import type { GroundComDataset } from '../types';
import { ANALYSIS_FIELDS, fieldByKey } from './fields';

/** Prefix for numeric extra-column keys in analysis pickers (`extra:<header>`)
 * — same convention as the base app's series.ts. */
export const EXTRA_SERIES_PREFIX = 'extra:';

export type AnalysisSeriesDef = {
  key: string;
  label: string;
  unit: string;
  get: (a: GroundComDataset) => Float32Array | Float64Array;
};

export function encodeExtraSeriesKey(columnHeader: string): string {
  return EXTRA_SERIES_PREFIX + columnHeader;
}

export function decodeExtraSeriesKey(key: string): string | null {
  if (!key.startsWith(EXTRA_SERIES_PREFIX)) return null;
  return key.slice(EXTRA_SERIES_PREFIX.length);
}

function nanSeries(n: number): Float64Array {
  return new Float64Array(n).fill(NaN);
}

export function numericExtraHeadersSorted(aircraftList: GroundComDataset[]): string[] {
  const set = new Set<string>();
  for (const a of aircraftList) {
    for (const [h, col] of Object.entries(a.raw.extras)) {
      if (col.kind === 'numeric') set.add(h);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

function pickExtraUnit(aircraftList: GroundComDataset[], header: string): string {
  for (const a of aircraftList) {
    const col = a.raw.extras[header];
    if (col?.kind === 'numeric' && col.unit) return col.unit;
  }
  return '';
}

export function getSeriesValues(a: GroundComDataset, key: string): Float32Array | Float64Array {
  const core = fieldByKey(key);
  if (core) return core.get(a);
  const hdr = decodeExtraSeriesKey(key);
  if (!hdr) return nanSeries(a.meta.rowCount);
  const col = a.raw.extras[hdr];
  if (col?.kind === 'numeric') return col.values;
  return nanSeries(a.meta.rowCount);
}

export function coreSeriesDefs(): AnalysisSeriesDef[] {
  return ANALYSIS_FIELDS.map((f) => ({ key: f.key, label: f.label, unit: f.unit, get: f.get }));
}

export function extraSeriesDefs(aircraftList: GroundComDataset[]): AnalysisSeriesDef[] {
  return numericExtraHeadersSorted(aircraftList).map((header) => ({
    key: encodeExtraSeriesKey(header),
    label: header,
    unit: pickExtraUnit(aircraftList, header),
    get: (a) => getSeriesValues(a, encodeExtraSeriesKey(header)),
  }));
}

/** Core mapped fields plus every numeric extra present in the loaded fleet. */
export function allSeriesDefs(aircraftList: GroundComDataset[]): AnalysisSeriesDef[] {
  return [...coreSeriesDefs(), ...extraSeriesDefs(aircraftList)];
}
