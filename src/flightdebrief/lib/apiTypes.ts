import type { FlightDebriefDatasetMeta, PlatformType } from './types';
import type { FlightPhaseSegment } from './flightPhases';
import type { EventLogRow } from './eventLog';
import type { CsvTextEncoding } from '../../lib/csv/encoding';

/**
 * Time-series arrays actually consumed by a chart or the map — plain JSON-safe
 * number arrays, produced by the Python backend for both real imports and
 * demo flights, so both produce/consume the exact same shape.
 */
export type AltitudeSeries = {
  id: string;
  label: string;
  values: number[];
};

/** One raw CSV column's values, keyed by its literal original header — the
 * personal-dashboard tab binds cards to these directly, not app roles. */
export type FlightDebriefColumnEntry = {
  kind: 'numeric' | 'string';
  label: string;
  values: (number | null)[] | string[];
};

export type FlightDebriefRawSeries = {
  timeSec: number[];
  lat: number[];
  lon: number[];
  /** Legacy single altitude field — always populated (falls back to whichever
   * source `altitudeSeries` chose as primary), kept for existing consumers. */
  altitude: number[];
  /** One or more named altitude sources (e.g. GPS vs. reported vs., later, a
   * barometer) — the UI shows a toggle when there's more than one. */
  altitudeSeries: AltitudeSeries[];
  speedKmh: number[];
  /** Fuel remaining, in liters — normalized server-side from whichever form
   * the source used (absolute reading, or percentage × tank capacity). */
  fuelLiters: number[];
  batteryVoltage: number[];
  engineTempC: number[];
  channel1Quality: number[];
  channel2Quality: number[];
  channel3Quality: number[];
  /** Every raw CSV column (mapped or not), keyed by its literal original
   * header — feeds the personal-dashboard tab's column picker. */
  columnsByName: Record<string, FlightDebriefColumnEntry>;
};

/** The "נתוני גיחה" tile values.
 *
 * Fields typed `| null` are genuinely absent when the source file lacks the
 * column they need — the UI renders a dash for those rather than a zero, so a
 * missing reading never reads as a real measurement of zero. */
export type OverviewStats = {
  /** Airborne time: touchdown minus wheels-up, from the weight-on-wheels
   * column. Falls back to the file's full span when `windowFromWow` is false. */
  durationSec: number;
  /** Whether the stats below were measured over a real WOW-derived airborne
   * window, or (false) over the whole file because no WOW column was mapped. */
  windowFromWow: boolean;
  takeoffTimeSec: number;
  landingTimeSec: number;
  /** Ground roll: brake release to wheels-up. Null without both a WOW and a
   * ground-speed column. */
  takeoffDurationSec: number | null;
  /** Great-circle path length over the airborne window, glitch-filtered. */
  distanceKm: number;
  /** Where `distanceKm` came from: the source's own odometer column when it is
   * mapped, otherwise summed great-circle steps between fixes. */
  distanceSource: 'odometer' | 'computed';
  maxAltitudeFt: number;
  maxAltitudeTimeSec: number | null;
  maxSpeedKmh: number;
  maxSpeedTimeSec: number | null;
  avgGroundSpeedKmh: number | null;
  avgBatteryV: number | null;
  /** Highest minus lowest fuel reading across the WHOLE file (the engine burns
   * fuel on the ground too), in liters. */
  fuelUsedL: number | null;
  /** `fuelUsedL` over the full first..last timestamp span, in liters/hour. */
  avgFuelConsumptionLph: number | null;
  /** Fuel remaining at touchdown — not at the last row of the file. */
  fuelAtLandingL: number | null;
  fuelAtTakeoffL: number | null;
  disconnectCount: number;
  rowCount: number;
};

export type LinkStat = {
  id: string;
  label: string;
  downPct: number;
  disconnectCount: number;
};

export type CommsStats = {
  disconnectCount: number;
  disconnectTotalSec: number;
  sustainedDisconnectCount: number;
  sustainedDisconnectTotalSec: number;
  gpsBlockedCount: number;
  avgSatellites: number;
  channelAvgQuality: [number, number, number];
  /** Boolean pass/fail comm links (real-world schema) — empty when the
   * source file has none, distinct from the percentage-quality channels above. */
  linkStats: LinkStat[];
};

export type ComponentStatus = {
  label: string;
  ok: boolean;
};

export type BatteryStats = {
  initialV: number;
  finalV: number;
  minV: number;
  maxV: number;
  /** Mean over every finite sample; null when the column has no readings. */
  avgV: number | null;
  dropV: number;
  dropPct: number;
};

export type FuelEngineStats = {
  capacityL: number;
  fuelAtTakeoffL: number;
  fuelAtLandingL: number;
  avgEngineLoad?: number;
  avgFuelTemp?: number;
};

export type FlightModeSegment = {
  /** `null` for a gap in the data (the source column had no value there). */
  value: number | null;
  colorHex: string;
  startIdx: number;
  endIdx: number;
  startTimeSec: number;
  endTimeSec: number;
};

export type FlightDebriefStatsBundle = {
  overview: OverviewStats;
  flightPhases: FlightPhaseSegment[];
  /** Real reported flight-mode segments (dynamically colored) — takes
   * priority over `flightPhases` in the UI when present; `null` when the
   * source file has no flight-mode column. */
  flightModeSegments: FlightModeSegment[] | null;
  eventLog: EventLogRow[];
  comms: CommsStats;
  /** Empty when the source file has no component-fault columns at all — the
   * UI shows a "TBD" placeholder rather than 4 fabricated statuses. */
  components: ComponentStatus[];
  /** `null` when the source file has no battery column at all — the UI shows
   * a "TBD" placeholder rather than a zeroed-out chart. */
  battery: BatteryStats | null;
  fuelEngine: FuelEngineStats;
  fuelConsumptionSeries: [number, number][];
};

/** Everything a flight's debrief view needs to render — no client-side recomputation. */
export type FlightDebriefBundle = {
  id: string;
  label: string;
  meta: FlightDebriefDatasetMeta;
  raw: FlightDebriefRawSeries;
  stats: FlightDebriefStatsBundle;
};

export type ImportFlightsResponse = {
  fileName: string;
  encodingUsed: Exclude<CsvTextEncoding, 'auto'>;
  /** Whether this import used an explicit saved mapping or auto-matching. */
  mappingSource: 'saved' | 'auto';
  flights: FlightDebriefBundle[];
};

// --------------------------------------------------------------------------
// Column mapping — the one-time wiring between what the app needs (roles) and
// what the source file actually calls its columns.
// --------------------------------------------------------------------------

/** One thing the app knows how to consume. The mapping screen renders one row
 * per role and asks which source column feeds it. */
export type FlightDebriefRole = {
  id: string;
  label: string;
  dataType: 'numeric' | 'angle_deg' | 'timestamp' | 'date' | 'categorical' | 'text' | 'boolean';
  /** Required roles block the import until wired. */
  required: boolean;
  unit: string | null;
  /** What the role is used for — shown as help text next to its row. */
  description: string | null;
  synonyms: string[];
};

/** One column as it exists in the uploaded file, with the backend's guess. */
export type ProfiledColumn = {
  name: string;
  inferredType: string;
  examples: string[];
  nonNullCount: number;
  uniqueValues: number | null;
  numericRange: { min: number; max: number } | null;
  proposedRoleId: string | null;
  confidence: number;
};

/** The persisted wiring. `roleByColumn` is keyed by source column name; a role
 * appears at most once among its values (enforced server-side on save). */
export type SavedColumnMapping = {
  version: number;
  updatedAt: number | null;
  roleByColumn: Record<string, string>;
  /** Columns deliberately dropped — not even kept as dashboard extras. */
  ignoredColumns: string[];
};

export type ProfileCsvResponse = {
  fileName: string;
  encodingUsed: Exclude<CsvTextEncoding, 'auto'>;
  rowCount: number;
  headers: string[];
  columns: ProfiledColumn[];
  roles: FlightDebriefRole[];
  savedMapping: SavedColumnMapping | null;
};

export type DemoFlightsResponse = {
  flights: FlightDebriefBundle[];
};

export type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    [key: string]: unknown;
  };
};

// --------------------------------------------------------------------------
// Database-backed flight search/load.
// --------------------------------------------------------------------------

/** Filters the search screen collects. All four are mandatory, and the date
 * range is capped at one year (enforced in the form and again server-side). */
export type FlightSearchFilters = {
  fromDate: string;
  toDate: string;
  tailNumber: string;
  platformType: PlatformType;
};

/** One candidate flight from the search query. `sessionNumber` is the unique
 * key the load query is run against. */
export type FlightSearchRow = {
  tailNumber: string;
  sessionNumber: string;
  takeoffTime: string;
};

export type FlightSearchResponse = {
  rows: FlightSearchRow[];
  rowCount: number;
  columns: string[];
};

/** Trino connection settings, identifiers, SQL and limits — all edited in
 * the administration screen, because the closed-environment image cannot be
 * changed on site.
 * `password` comes back masked and is never sent in the clear. */
export type DbConfig = {
  version: number;
  updatedAt: number | null;
  host: string;
  port: string;
  user: string;
  password: string;
  httpScheme: string;
  /** `true`, `false`, or a CA-bundle path. Accepts a pasted Python literal
   * (`r'\srv\certs\ca.pem'`) — the wrapper is stripped server-side. */
  verify: string;
  /** The CA certificate itself, pasted or dropped into the settings screen.
   * Takes precedence over `verify` — supplying the certificate is unambiguous
   * about what should be trusted, and needs no cluster access to mount. */
  caCertPem: string;
  /** Anything else trino.dbapi.connect accepts (catalog, schema, timezone,
   * max_attempts…). Merged last, so it can also override the fields above. */
  extraConnect: Record<string, string>;
  table: string;
  tailColumn: string;
  sessionColumn: string;
  wowColumn: string;
  timestampColumn: string;
  searchSql: string;
  loadSql: string;
  maxFlightRows: number;
  maxSearchRows: number;
  queryTimeoutSec: number;
  configured: boolean;
  /** Names of the still-blank required fields. */
  missing: string[];
};

export type DbTestResult = {
  ok: boolean;
  query: 'search' | 'load';
  rowCount: number;
  columns: string[];
  /** The statement actually sent, so a wrong column name is visible on site. */
  renderedSql: string;
  params: string[];
  preview: Record<string, string>[];
};
