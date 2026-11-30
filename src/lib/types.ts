/**
 * Shared domain types.
 *
 * NOTE: this file contains only type/interface declarations, so it emits no
 * JavaScript and therefore never appears in a source map. It was rebuilt by
 * reading every usage site of these types across the codebase; the shapes
 * below should match the original exactly, but double-check field names
 * against your own records if anything looks off.
 */

export type AltitudeSource = 'auto' | 'baro' | 'gps';

export type LinkTarget = 'orbit' | 'ground';

export type SatelliteConfig = {
  linkTarget: LinkTarget;
  /** Satellite orbital slot longitude (deg), or ground-station longitude when linkTarget === 'ground'. */
  longitudeDeg: number;
  /** Ground-station latitude (deg). Unused for 'orbit' (equatorial slot assumed). */
  latitudeDeg: number;
  /** Satellite altitude above Earth (km) for 'orbit' (GEO ≈ 35786), or ground-station altitude (km) for 'ground'. */
  altitudeKm: number;
  /** Antenna boresight direction in aircraft body frame, e.g. [0, 0, 1] for a top-mounted antenna. */
  antennaBody: [number, number, number];
};

export type ExtraColumn =
  | { kind: 'numeric'; label: string; values: Float64Array; unit?: string }
  | { kind: 'string'; label: string; values: string[] };

export type RawColumns = {
  timeSec: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  baroAlt: Float64Array;
  gpsAlt: Float64Array;
  roll: Float32Array;
  pitch: Float32Array;
  heading: Float32Array;
  antMechAzimuth: Float32Array;
  antRxElevation: Float32Array;
  antTxElevation: Float32Array;
  uavEsNo: Float32Array;
  gdtEsNo: Float32Array;
  gdtRssi: Float32Array;
  inboundDataRate: string[];
  extras: Record<string, ExtraColumn>;
};

export type DerivedColumns = {
  selectedAltFt: Float64Array;
  satAngleDeg: Float32Array;
  headingRateDegPerSec: Float32Array;
};

export type ColorBand = {
  name: 'green' | 'darkGreen' | 'yellow' | 'orange' | 'red' | 'gray';
  hex: string;
};

export type Bbox = {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
};

export type AircraftDatasetMeta = {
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

export type AircraftDataset = {
  id: string;
  label: string;
  color: string;
  raw: RawColumns;
  derived: DerivedColumns;
  meta: AircraftDatasetMeta;
};

export type ImportProgress = (
  | { kind: 'idle' }
  | { kind: 'reading'; fileName: string }
  /** A terminal log being read line by line: `fraction` of the text done. */
  | { kind: 'reading_log'; fileName: string; fraction: number; rows: number }
  | { kind: 'profiling'; fileName: string }
  | { kind: 'awaiting_mapping'; fileName: string }
  | { kind: 'parsing'; fileName: string; rows: number; bytesRead: number; totalBytes: number }
  | { kind: 'validating'; fileName: string }
  /** Building aircraft `step` of `steps` (one per terminal in a multi-aircraft file). */
  | { kind: 'deriving'; fileName: string; step?: number; steps?: number }
  | { kind: 'done'; fileName: string; aircraftId: string }
  | { kind: 'cancelled'; fileName: string }
  | { kind: 'error'; fileName: string; message: string }
) & {
  /** Overall 0–100, when the import can tell (a log can; a CSV's parse
   * does not report its position). Absent means "working, amount unknown". */
  percent?: number;
};
