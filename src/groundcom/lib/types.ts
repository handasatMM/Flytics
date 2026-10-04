import type { Bbox, ExtraColumn } from '../../lib/types';

export type { ExtraColumn, Bbox };

/** One admin-configured ground tower — see src/lib/towersApi.ts (the same
 * shape, just re-exported here for convenience within this module). */
export type { Tower } from '../../lib/towersApi';

export type GroundComRawColumns = {
  timeSec: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  altitude: Float64Array;
  heading: Float32Array;
  pitch: Float32Array;
  roll: Float32Array;
  /** Raw string per row, e.g. "Gnd2" — resolved against a tower's `number` by
   * stripping the non-numeric prefix (see lib/towerLink.ts). */
  gndStationCmd: string[];
  /** The ground tower's own measured pointing angle toward the aircraft. */
  gndAntennaElevation: Float32Array;
  gndAntennaAzimuth: Float32Array;
  /** Raw string per row naming the live aircraft antenna, e.g. "Up" / "DOWN".
   * Kept verbatim rather than normalised at import so an unexpected value is
   * visible in the telemetry grid instead of being silently turned into one of
   * the two expected ones; parseAntennaSelection (lib/antenna.ts) is what
   * interprets it, and it is deliberately case-insensitive. */
  antSelectInd: string[];
  /** The aircraft's own commanded/indicated antenna pointing angle. */
  adtAntennaElevationCmd: Float32Array;
  adtAntennaAzimuthInd: Float32Array;
  extras: Record<string, ExtraColumn>;
};

/** Computed at import time (see features/upload/importer.ts), same spirit as
 * the base app's `derived.satAngleDeg`/`headingRateDegPerSec` — values no
 * source file carries directly but that the analysis surfaces need. */
export type GroundComDerivedColumns = {
  headingRateDegPerSec: Float32Array;
  /** |gndAntennaElevation - adtAntennaElevationCmd| per row — a simple
   * reported-value delta, not a rigorous line-of-sight computation (that
   * lives in Tower3DPreview.tsx, which has real aircraft/tower positions to
   * work with). Still directly meaningful here: it's "how far apart do the
   * two ends report their own pointing angle," which is exactly what the
   * analysis panel's insight cards and charts are about. */
  elevationDeltaDeg: Float64Array;
  /** Shortest-path |gndAntennaAzimuth - adtAntennaAzimuthInd| per row, same
   * reported-delta spirit as elevationDeltaDeg. */
  azimuthDeltaDeg: Float64Array;
};

export type GroundComDatasetMeta = {
  fileName: string;
  rowCount: number;
  durationSec: number;
  loadedAt: number;
  bbox: Bbox;
  mapping?: {
    roleByColumn: Record<string, string>;
    extraColumns: string[];
  };
};

export type GroundComDataset = {
  id: string;
  label: string;
  color: string;
  raw: GroundComRawColumns;
  derived: GroundComDerivedColumns;
  meta: GroundComDatasetMeta;
};

export type ImportProgress =
  | { kind: 'idle' }
  | { kind: 'reading'; fileName: string }
  | { kind: 'profiling'; fileName: string }
  | { kind: 'awaiting_mapping'; fileName: string }
  | { kind: 'parsing'; fileName: string; rows: number; bytesRead: number; totalBytes: number }
  | { kind: 'validating'; fileName: string }
  | { kind: 'deriving'; fileName: string }
  | { kind: 'done'; fileName: string; aircraftId: string }
  | { kind: 'cancelled'; fileName: string }
  | { kind: 'error'; fileName: string; message: string };
