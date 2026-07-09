import type { AircraftDataset } from '../types';

/**
 * Shared registry of numeric fields available to cross-file analysis.
 *
 * Each entry knows how to extract a typed-array column from an aircraft
 * dataset. Used by the correlation matrix and the regression picker so they
 * always offer the same vocabulary.
 */

export type AnalysisField = {
  key: string;
  label: string;
  unit: string;
  get: (a: AircraftDataset) => Float32Array | Float64Array;
};

export const ANALYSIS_FIELDS: AnalysisField[] = [
  { key: 'roll',            label: 'Roll',            unit: 'deg',  get: (a) => a.raw.roll },
  { key: 'pitch',           label: 'Pitch',           unit: 'deg',  get: (a) => a.raw.pitch },
  { key: 'heading',         label: 'Heading',         unit: 'deg',  get: (a) => a.raw.heading },
  { key: 'turnRate',        label: 'Turn rate',       unit: '°/s',  get: (a) => a.derived.headingRateDegPerSec },
  { key: 'satAngle',        label: 'Sat angle',       unit: 'deg',  get: (a) => a.derived.satAngleDeg },
  { key: 'antRxElev',       label: 'Ant RX elev',     unit: 'deg',  get: (a) => a.raw.antRxElevation },
  { key: 'antTxElev',       label: 'Ant TX elev',     unit: 'deg',  get: (a) => a.raw.antTxElevation },
  { key: 'antMechAzimuth',  label: 'Ant azimuth',     unit: 'deg',  get: (a) => a.raw.antMechAzimuth },
  { key: 'baroAlt',         label: 'Baro altitude',   unit: 'ft',   get: (a) => a.raw.baroAlt },
  { key: 'gpsAlt',          label: 'GPS altitude',    unit: 'ft',   get: (a) => a.raw.gpsAlt },
  { key: 'altitude',        label: 'Selected alt',    unit: 'ft',   get: (a) => a.derived.selectedAltFt },
  { key: 'uavEsNo',         label: 'UAV Es/No',       unit: 'dB',   get: (a) => a.raw.uavEsNo },
  { key: 'gdtEsNo',         label: 'GDT Es/No',       unit: 'dB',   get: (a) => a.raw.gdtEsNo },
  { key: 'gdtRssi',         label: 'GDT RSSI',        unit: 'dBm',  get: (a) => a.raw.gdtRssi },
];

export function fieldByKey(key: string): AnalysisField | undefined {
  return ANALYSIS_FIELDS.find((f) => f.key === key);
}

/** Default Pearson matrix parameters (subset of `ANALYSIS_FIELDS` keys). */
export const DEFAULT_CORRELATION_MATRIX_KEYS: readonly string[] = [
  'roll', 'pitch', 'heading', 'turnRate',
  'satAngle', 'antRxElev', 'antTxElev', 'altitude',
  'uavEsNo', 'gdtEsNo', 'gdtRssi',
];
