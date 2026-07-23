import type { SupernovaDataset } from '../types';
import { SUPERNOVA_ANALYSIS_FIELDS, supernovaFieldByKey } from './fields';

/** Prefix for numeric extra-column keys in analysis pickers (`extra:<header>`). */
export const EXTRA_SERIES_PREFIX = 'extra:';

export type SupernovaSeriesDef = {
  key: string;
  label: string;
  unit: string;
  get: (a: SupernovaDataset) => Float32Array | Float64Array;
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
export function numericExtraHeadersSorted(aircraftList: SupernovaDataset[]): string[] {
  const set = new Set<string>();
  for (const a of aircraftList) {
    for (const [h, col] of Object.entries(a.raw.extras)) {
      if (col.kind === 'numeric') set.add(h);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

function pickExtraUnit(aircraftList: SupernovaDataset[], header: string): string {
  for (const a of aircraftList) {
    const col = a.raw.extras[header];
    if (col?.kind === 'numeric' && col.unit) return col.unit;
  }
  return '';
}

/** Resolve one quantitative series column from an entity (core role or numeric extra). */
export function getSeriesValues(a: SupernovaDataset, key: string): Float32Array | Float64Array {
  const core = supernovaFieldByKey(key);
  if (core) return core.get(a);
  const hdr = decodeExtraSeriesKey(key);
  if (!hdr) return nanSeries(a.meta.rowCount);
  const col = a.raw.extras[hdr];
  if (col?.kind === 'numeric') return col.values;
  return nanSeries(a.meta.rowCount);
}

export function coreSeriesDefs(): SupernovaSeriesDef[] {
  return SUPERNOVA_ANALYSIS_FIELDS.map((f) => ({ key: f.key, label: f.label, unit: f.unit, get: f.get }));
}

export function extraSeriesDefs(aircraftList: SupernovaDataset[]): SupernovaSeriesDef[] {
  return numericExtraHeadersSorted(aircraftList).map((header) => ({
    key: encodeExtraSeriesKey(header),
    label: header,
    unit: pickExtraUnit(aircraftList, header),
    get: (a) => getSeriesValues(a, encodeExtraSeriesKey(header)),
  }));
}

/** Core mapped fields plus every numeric extra present in the loaded fleet. */
export function allSeriesDefs(aircraftList: SupernovaDataset[]): SupernovaSeriesDef[] {
  return [...coreSeriesDefs(), ...extraSeriesDefs(aircraftList)];
}

/** Look up one series def by key (core role or `extra:<header>`) from the fleet's full set. */
export function resolveSeriesDef(key: string, aircraftList: SupernovaDataset[]): SupernovaSeriesDef | undefined {
  return allSeriesDefs(aircraftList).find((d) => d.key === key);
}
