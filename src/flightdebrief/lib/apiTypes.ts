import type { FlightDebriefDatasetMeta } from './types';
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
  batteryVoltage: number[];
  engineTempC: number[];
  channel1Quality: number[];
  channel2Quality: number[];
  channel3Quality: number[];
  /** Every raw CSV column (mapped or not), keyed by its literal original
   * header — feeds the personal-dashboard tab's column picker. */
  columnsByName: Record<string, FlightDebriefColumnEntry>;
};

export type OverviewStats = {
  durationSec: number;
  distanceKm: number;
  maxAltitudeFt: number;
  maxSpeedKmh: number;
  fuelAtLandingL: number;
  fuelAtTakeoffL: number;
  disconnectCount: number;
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
  flights: FlightDebriefBundle[];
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
