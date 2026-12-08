import type { AircraftDataset } from '../types';
import { ANALYSIS_FIELDS, fieldByKey, fieldShown } from './fields';

/** Prefix for numeric extra-column keys in analysis pickers (`extra:<header>`). */
export const EXTRA_SERIES_PREFIX = 'extra:';

export type AnalysisSeriesDef = {
  key: string;
  label: string;
  unit: string;
  get: (a: AircraftDataset) => Float32Array | Float64Array;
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

/** Numeric sample columns across the fleet (sorted headers). */
export function numericExtraHeadersSorted(aircraftList: AircraftDataset[]): string[] {
  const set = new Set<string>();
  for (const a of aircraftList) {
    for (const [h, col] of Object.entries(a.raw.extras)) {
      if (col.kind === 'numeric') set.add(h);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

function pickExtraUnit(aircraftList: AircraftDataset[], header: string): string {
  for (const a of aircraftList) {
    const col = a.raw.extras[header];
    if (col?.kind === 'numeric' && col.unit) return col.unit;
  }
  return '';
}

/** Resolve one quantitative series column from an aircraft (core role or numeric extra). */
export function getSeriesValues(a: AircraftDataset, key: string): Float32Array | Float64Array {
  const core = fieldByKey(key);
  if (core) return core.get(a);
  const hdr = decodeExtraSeriesKey(key);
  if (!hdr) return nanSeries(a.meta.rowCount);
  const col = a.raw.extras[hdr];
  if (col?.kind === 'numeric') return col.values;
  return nanSeries(a.meta.rowCount);
}

export function coreSeriesDefs(): AnalysisSeriesDef[] {
  return ANALYSIS_FIELDS.filter(fieldShown).map((f) => ({
    key: f.key,
    label: f.label,
    unit: f.unit,
    get: f.get,
  }));
}

export function extraSeriesDefs(aircraftList: AircraftDataset[]): AnalysisSeriesDef[] {
  return numericExtraHeadersSorted(aircraftList).map((header) => ({
    key: encodeExtraSeriesKey(header),
    label: header,
    unit: pickExtraUnit(aircraftList, header),
    get: (a) => getSeriesValues(a, encodeExtraSeriesKey(header)),
  }));
}

/** Core mapped fields plus every numeric extra present in the loaded fleet. */
export function allSeriesDefs(aircraftList: AircraftDataset[]): AnalysisSeriesDef[] {
  return [...coreSeriesDefs(), ...extraSeriesDefs(aircraftList)];
}

export function resolveSeriesDef(key: string, aircraftList: AircraftDataset[]): AnalysisSeriesDef | undefined {
  const core = fieldByKey(key);
  if (core) {
    return { key: core.key, label: core.label, unit: core.unit, get: core.get };
  }
  const hdr = decodeExtraSeriesKey(key);
  if (!hdr) return undefined;
  const any = aircraftList.some((a) => a.raw.extras[hdr]?.kind === 'numeric');
  if (!any) return undefined;
  return {
    key,
    label: hdr,
    unit: pickExtraUnit(aircraftList, hdr),
    get: (a) => getSeriesValues(a, key),
  };
}
