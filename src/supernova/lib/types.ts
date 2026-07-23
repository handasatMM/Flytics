import type { ExtraColumn, Bbox } from '../../lib/types';

export type SupernovaRawColumns = {
  /** Combined Date+Time as absolute epoch seconds (see importer's date/time merge). */
  timeSec: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  terminalId: string[];
  downloadMbps: Float32Array;
  uploadMbps: Float32Array;
  latencyMs: Float32Array;
  pingDropRate: Float32Array;
  signalQuality: Float32Array;
  uptimeSec: Float32Array;
  obstructions: Float32Array;
  softwareVersion: string[];
  ipv4: string[];
  warnings: string[];
  telemetryId: string[];
  tailNumber: string[];
  altitude: Float64Array;
  horizontalSpeedKmh: Float32Array;
  verticalSpeedKmh: Float32Array;
  gpsSatellitesCount: Float32Array;
  gpsReady: string[];
  gpsEnabled: string[];
  gpsTime: Float32Array;
  sigmaM: Float32Array;
  source: string[];
  extras: Record<string, ExtraColumn>;
};

export type SupernovaDerivedColumns = {
  /** Course-over-ground from consecutive lat/lon (no real heading field in this schema). */
  headingDeg: Float32Array;
  /** Climb/descent angle from vertical vs. horizontal speed (no real pitch field). */
  pitchDeg: Float32Array;
};

export type SupernovaDatasetMeta = {
  fileName: string;
  rowCount: number;
  durationSec: number;
  loadedAt: number;
  bbox: Bbox;
  /** Tail number this dataset was split out for, if the source file had more than one. */
  tailNumber?: string;
  mapping?: {
    roleByColumn: Record<string, string>;
    extraColumns: string[];
  };
};

export type SupernovaDataset = {
  id: string;
  label: string;
  color: string;
  raw: SupernovaRawColumns;
  derived: SupernovaDerivedColumns;
  meta: SupernovaDatasetMeta;
};

export type SupernovaImportProgress =
  | { kind: 'idle' }
  | { kind: 'reading'; fileName: string }
  | { kind: 'awaiting_sheets'; fileName: string }
  | { kind: 'profiling'; fileName: string }
  | { kind: 'awaiting_mapping'; fileName: string }
  | { kind: 'parsing'; fileName: string; rows: number; bytesRead: number; totalBytes: number }
  | { kind: 'validating'; fileName: string }
  | { kind: 'done'; fileName: string; aircraftIds: string[] }
  | { kind: 'cancelled'; fileName: string }
  | { kind: 'error'; fileName: string; message: string };
