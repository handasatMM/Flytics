import type { ExtraColumn, Bbox } from '../../lib/types';

export type PlatformType = 'fixedWing' | 'rotary' | 'jet';

export const PLATFORM_LABELS: Record<PlatformType, string> = {
  fixedWing: 'כנף קבועה',
  rotary: 'רוטור',
  jet: 'סילון',
};

export type FlightDebriefRawColumns = {
  /** Combined Date+Time as absolute epoch seconds (same merge approach as Supernova). */
  timeSec: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  altitude: Float64Array;
  speedKmh: Float32Array;
  fuelPercent: Float32Array;
  batteryVoltage: Float32Array;
  engineTempC: Float32Array;
  /** Three redundant comm links — channel 1 is the primary link (most disconnect-prone). */
  channel1Quality: Float32Array;
  channel2Quality: Float32Array;
  channel3Quality: Float32Array;
  gpsBlocked: string[];
  gpsSatellites: Float32Array;
  tailNumber: string[];
  sortieId: string[];
  platformType: string[];
  /** Per-component fault flags — a component is reported "not ok" if it faults at any point. */
  component1Fault: string[];
  component2Fault: string[];
  component3Fault: string[];
  component4Fault: string[];
  /** Optional; usually constant per flight. Falls back to a generic default when absent. */
  fuelCapacityLiters: Float32Array;
  extras: Record<string, ExtraColumn>;
};

export type FlightDebriefDatasetMeta = {
  fileName: string;
  rowCount: number;
  durationSec: number;
  loadedAt: number;
  bbox: Bbox;
  tailNumber: string;
  sortieId: string;
  platformType: PlatformType;
  /** Calendar date of the flight, yyyy-mm-dd, derived from the first valid row. */
  date: string;
  mapping?: {
    roleByColumn: Record<string, string>;
    extraColumns: string[];
  };
};

export type FlightDebriefDataset = {
  id: string;
  label: string;
  color: string;
  raw: FlightDebriefRawColumns;
  meta: FlightDebriefDatasetMeta;
};

export type FlightDebriefImportProgress =
  | { kind: 'idle' }
  | { kind: 'reading'; fileName: string }
  | { kind: 'profiling'; fileName: string }
  | { kind: 'awaiting_mapping'; fileName: string }
  | { kind: 'parsing'; fileName: string; rows: number; bytesRead: number; totalBytes: number }
  | { kind: 'validating'; fileName: string }
  | { kind: 'done'; fileName: string; flightIds: string[] }
  | { kind: 'cancelled'; fileName: string }
  | { kind: 'error'; fileName: string; message: string };
