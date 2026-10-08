import type { NumericSeries, FlightDebriefBundle } from '../../flightdebrief/lib/apiTypes';
import type { SahronRoleGroup } from './schema/roles';

/**
 * סהרון's own analysis layer.
 *
 * Everything here is computed in the browser from typed arrays, and covers the
 * part of the סהרון export that שובל has no equivalent for: a piston engine,
 * a six-channel fuel system, mass/balance and wind. The שובל-shaped parts of a
 * flight (map track, altitude, overview tiles, personal dashboard) stay in the
 * shared `FlightDebriefBundle` so every existing screen renders them unchanged.
 */

/** One role's min/max/mean over the flight. No percentiles: those need a sort
 * per column, which at 700k x 50 columns is the single most expensive thing
 * this layer could do, for numbers none of these tabs show. */
export type RoleStat = {
  roleId: string;
  label: string;
  unit: string | null;
  /** Finite samples. 0 means the column exists but carried no readings. */
  n: number;
  min: number;
  max: number;
  mean: number;
};

/** The stats table at the bottom of each tab. */
export type GroupStats = {
  group: SahronRoleGroup;
  stats: RoleStat[];
};

/**
 * Cylinder-head-temperature balance.
 *
 * The headline engine-health number on a multi-cylinder piston engine: the
 * cylinders should track each other, and one drifting away from the others is
 * the classic early signature of a developing fault (injector, plug, induction
 * leak). The absolute temperatures can be perfectly in range while the spread
 * between them is not, which is why this is computed rather than left to three
 * lines on a chart.
 */
export type CylinderBalance = {
  cylinders: { roleId: string; label: string; meanC: number; maxC: number }[];
  /** Worst instantaneous hottest-minus-coldest across the flight. */
  maxSpreadC: number;
  maxSpreadTimeSec: number | null;
  /** Mean spread, which is the number that says whether the engine runs even. */
  meanSpreadC: number;
  /** Which cylinder ran hottest on average. */
  hottestRoleId: string;
  /**
   * How many instants the spread could actually be measured at — i.e. where at
   * least two cylinders had a recent reading. Surfaced because these columns
   * can be sparse: a mean spread drawn from a few dozen instants deserves less
   * confidence than one drawn from half a million, and hiding the difference
   * would present both as equally solid.
   */
  samples: number;
};

/**
 * Fuel accounting, cross-checked two ways.
 *
 * The export carries both a cumulative litres counter and an instantaneous
 * litres-per-minute flow. Integrating the flow should reproduce the counter; a
 * meaningful gap between them means one of the two sensors is wrong, which is
 * worth surfacing rather than silently trusting whichever is read first.
 */
export type FuelBudget = {
  /** Last minus first of the cumulative counter. */
  usedFromCounterL: number | null;
  /** Flow integrated over time with the trapezoid rule. */
  usedFromFlowL: number | null;
  /** Signed difference, counter minus integrated flow. */
  discrepancyL: number | null;
  /** Drop in the measured fuel mass, which is a third, independent witness. */
  massDropKg: number | null;
  meanFlowLPerMin: number | null;
  /** Remaining mass divided by mean burn — only meaningful with both columns. */
  enduranceAtMeanFlowMin: number | null;
};

export type MassBalance = {
  massStartKg: number;
  massEndKg: number;
  massDropKg: number;
  cgStartM: number;
  cgEndM: number;
  cgMinM: number;
  cgMaxM: number;
  /** How far the centre of gravity moved in total — the airworthiness number. */
  cgTravelM: number;
};

export type WindAnalysis = {
  meanWindKt: number;
  maxWindKt: number;
  /**
   * Mean along-track wind component, positive for a headwind.
   *
   * Computed as windSpeed * cos(windDirection - heading), which assumes the
   * source's wind direction is the direction the wind blows FROM — the
   * meteorological convention. If a future export flips that convention the
   * sign here flips with it, so it is stated rather than implied.
   */
  meanHeadwindKt: number | null;
  maxHeadwindKt: number | null;
  maxTailwindKt: number | null;
  /** Mean true airspeed and ground speed, which should differ by about the
   * mean headwind. Shown side by side so an inconsistency is visible. */
  meanTasKt: number | null;
  meanGroundSpeedKt: number | null;
};

/** Climb / cruise / descent, from the barometric climb rate. */
export type VerticalPhase = 'climb' | 'cruise' | 'descent';

export type VerticalPhaseSegment = {
  phase: VerticalPhase;
  startIdx: number;
  endIdx: number;
  startTimeSec: number;
  endTimeSec: number;
};

export type VerticalProfile = {
  segments: VerticalPhaseSegment[];
  climbSec: number;
  cruiseSec: number;
  descentSec: number;
  maxClimbRateFtMin: number;
  maxDescentRateFtMin: number;
};

export type SahronAnalysis = {
  groups: GroupStats[];
  cylinders: CylinderBalance | null;
  fuelBudget: FuelBudget;
  massBalance: MassBalance | null;
  wind: WindAnalysis | null;
  verticalProfile: VerticalProfile | null;
  /**
   * True when the position columns held radians and were converted on import.
   * Worth surfacing rather than fixing silently: it means the file disagreed
   * with what its own column names claimed, which is a problem at the source.
   */
  positionUnitsCorrected: boolean;
  /**
   * roleId -> series, so a tab charts by role without having to know which
   * source column fed it. Only roles the file actually carried appear.
   */
  seriesByRole: Record<string, NumericSeries>;
};

/** A סהרון flight: the shared bundle every existing screen renders, plus the
 * analysis only סהרון's tabs read. */
export type SahronFlightBundle = FlightDebriefBundle & {
  sahron: SahronAnalysis;
};

export function isSahronFlight(
  flight: FlightDebriefBundle,
): flight is SahronFlightBundle {
  return (flight as SahronFlightBundle).sahron !== undefined;
}
