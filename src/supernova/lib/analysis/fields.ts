import type { SupernovaDataset } from '../types';

export type SupernovaAnalysisField = {
  key: string;
  label: string;
  unit: string;
  get: (a: SupernovaDataset) => Float32Array | Float64Array;
};

/** Numeric fields available for Supernova's charts and disconnect-parameter picker. */
export const SUPERNOVA_ANALYSIS_FIELDS: SupernovaAnalysisField[] = [
  { key: 'downloadMbps',       label: 'Download',        unit: 'Mbps', get: (a) => a.raw.downloadMbps },
  { key: 'uploadMbps',         label: 'Upload',           unit: 'Mbps', get: (a) => a.raw.uploadMbps },
  { key: 'latencyMs',          label: 'Latency',          unit: 'ms',   get: (a) => a.raw.latencyMs },
  { key: 'pingDropRate',       label: 'Ping drop rate',   unit: '%',    get: (a) => a.raw.pingDropRate },
  { key: 'signalQuality',      label: 'Signal quality',   unit: '%',    get: (a) => a.raw.signalQuality },
  { key: 'uptimeSec',          label: 'Uptime',           unit: 'sec',  get: (a) => a.raw.uptimeSec },
  { key: 'obstructions',       label: 'Obstructions',     unit: '',     get: (a) => a.raw.obstructions },
  { key: 'altitude',           label: 'Altitude',         unit: '',     get: (a) => a.raw.altitude },
  { key: 'horizontalSpeedKmh', label: 'Horizontal speed', unit: 'km/h', get: (a) => a.raw.horizontalSpeedKmh },
  { key: 'verticalSpeedKmh',   label: 'Vertical speed',   unit: 'km/h', get: (a) => a.raw.verticalSpeedKmh },
  { key: 'gpsSatellitesCount', label: 'GPS satellites',   unit: '',     get: (a) => a.raw.gpsSatellitesCount },
  { key: 'sigmaM',             label: 'Sigma',            unit: 'm',    get: (a) => a.raw.sigmaM },
];

export function supernovaFieldByKey(key: string): SupernovaAnalysisField | undefined {
  return SUPERNOVA_ANALYSIS_FIELDS.find((f) => f.key === key);
}
