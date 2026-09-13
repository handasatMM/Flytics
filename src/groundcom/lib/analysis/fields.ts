import type { GroundComDataset } from '../types';

/** Numeric fields offered by the disconnect-rule dropdown (TopStrip) — same
 * role as src/lib/analysis/fields.ts, against this module's own schema. */
export type AnalysisField = {
  key: string;
  label: string;
  unit: string;
  get: (a: GroundComDataset) => Float32Array | Float64Array;
};

export const ANALYSIS_FIELDS: AnalysisField[] = [
  { key: 'altitude', label: 'Altitude', unit: 'ft', get: (a) => a.raw.altitude },
  { key: 'heading', label: 'Heading', unit: 'deg', get: (a) => a.raw.heading },
  { key: 'pitch', label: 'Pitch', unit: 'deg', get: (a) => a.raw.pitch },
  { key: 'roll', label: 'Roll', unit: 'deg', get: (a) => a.raw.roll },
  { key: 'gndAntennaElevation', label: 'Ground antenna elevation', unit: 'deg', get: (a) => a.raw.gndAntennaElevation },
  { key: 'gndAntennaAzimuth', label: 'Ground antenna azimuth', unit: 'deg', get: (a) => a.raw.gndAntennaAzimuth },
  { key: 'adtAntennaElevationCmd', label: 'Aircraft antenna elevation', unit: 'deg', get: (a) => a.raw.adtAntennaElevationCmd },
  { key: 'adtAntennaAzimuthInd', label: 'Aircraft antenna azimuth', unit: 'deg', get: (a) => a.raw.adtAntennaAzimuthInd },
  { key: 'headingRateDegPerSec', label: 'Turn rate', unit: '°/s', get: (a) => a.derived.headingRateDegPerSec },
  { key: 'elevationDeltaDeg', label: 'Elevation delta (ground vs aircraft)', unit: 'deg', get: (a) => a.derived.elevationDeltaDeg },
  { key: 'azimuthDeltaDeg', label: 'Azimuth delta (ground vs aircraft)', unit: 'deg', get: (a) => a.derived.azimuthDeltaDeg },
];

/** Default correlation-matrix selection — mirrors the base app's own default
 * set (a handful of the most immediately relevant fields, not everything). */
export const DEFAULT_CORRELATION_MATRIX_KEYS: readonly string[] = [
  'roll', 'heading', 'headingRateDegPerSec',
  'gndAntennaElevation', 'gndAntennaAzimuth', 'adtAntennaElevationCmd', 'adtAntennaAzimuthInd',
  'elevationDeltaDeg', 'azimuthDeltaDeg',
];

export function fieldByKey(key: string): AnalysisField | undefined {
  return ANALYSIS_FIELDS.find((f) => f.key === key);
}
