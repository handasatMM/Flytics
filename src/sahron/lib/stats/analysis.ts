import type { NumericSeries } from '../../../flightdebrief/lib/apiTypes';
import type {
  CylinderBalance, FuelBudget, GroupStats, MassBalance, RoleStat,
  VerticalPhase, VerticalPhaseSegment, VerticalProfile, WindAnalysis,
} from '../types';
import { SAHRON_ROLES, type SahronRoleGroup } from '../schema/roles';
import {
  argMax, extent, firstFinite, integrate, lastFinite, mean, movingAverage,
} from './kernels';

const DEG_TO_RAD = Math.PI / 180;

/** Per-role min/max/mean for every group, skipping roles the file didn't carry. */
export function groupStats(seriesByRole: Record<string, NumericSeries>): GroupStats[] {
  const byGroup = new Map<SahronRoleGroup, RoleStat[]>();
  for (const role of SAHRON_ROLES) {
    const series = seriesByRole[role.id];
    if (!series) continue;
    const e = extent(series);
    if (e.n === 0) continue;
    const list = byGroup.get(role.group) ?? [];
    list.push({
      roleId: role.id,
      label: role.label,
      unit: role.unit ?? null,
      n: e.n,
      min: e.min,
      max: e.max,
      mean: e.mean,
    });
    byGroup.set(role.group, list);
  }
  return [...byGroup.entries()].map(([group, stats]) => ({ group, stats }));
}

const CYLINDER_ROLES = ['cht1', 'cht2', 'cht3'] as const;

/** A carried-forward cylinder reading older than this many ROWS is not
 * comparable with a fresh one any more (this platform is keyed by row — see
 * xAxisMode.ts). Twenty rows is long enough to bridge a sparse column's
 * reporting interval, short enough that the two readings still describe the
 * same moment in the flight. */
const CYLINDER_STALE_SEC = 20;

/**
 * Cylinder-head-temperature balance. Needs at least two cylinders — a spread
 * is meaningless with one, and reporting 0 would read as "perfectly even".
 */
export function cylinderBalance(
  seriesByRole: Record<string, NumericSeries>,
  timeSec: NumericSeries,
): CylinderBalance | null {
  const present = CYLINDER_ROLES
    .map((roleId): { roleId: string; series: NumericSeries | undefined } => (
      { roleId, series: seriesByRole[roleId] }
    ))
    .filter((c): c is { roleId: string; series: NumericSeries } => c.series !== undefined);
  if (present.length < 2) return null;

  const cylinders = present.map(({ roleId, series }) => {
    const e = extent(series);
    const role = SAHRON_ROLES.find((r) => r.id === roleId)!;
    return { roleId, label: role.label, meanC: e.mean, maxC: e.max };
  });
  if (cylinders.every((c) => !Number.isFinite(c.meanC))) return null;

  const rows = Math.min(...present.map((c) => c.series.length), timeSec.length);
  let maxSpread = -Infinity;
  let maxSpreadIdx = -1;
  let spreadSum = 0;
  let spreadCount = 0;

  // Each cylinder's last reading is carried forward, because these columns can
  // report on different rows from each other — a sparse export may give CHT1 on
  // one row and CHT2 on the next, and demanding that two cylinders report on the
  // SAME row would find almost no comparable instants and call the engine
  // unmeasurable. A carried value goes stale after CYLINDER_STALE_SEC so the
  // comparison is always between roughly simultaneous readings.
  const lastValue = new Float64Array(present.length).fill(NaN);
  const lastTime = new Float64Array(present.length).fill(NaN);

  for (let i = 0; i < rows; i++) {
    const t = timeSec[i]!;
    if (!Number.isFinite(t)) continue;

    let updated = false;
    for (let c = 0; c < present.length; c++) {
      const v = present[c]!.series[i]!;
      if (!Number.isFinite(v)) continue;
      lastValue[c] = v;
      lastTime[c] = t;
      updated = true;
    }
    // Only evaluate where something actually changed; otherwise every row of a
    // sparse file would contribute the same carried-forward spread repeatedly
    // and drag the mean toward whatever the quiet stretches looked like.
    if (!updated) continue;

    let hottest = -Infinity;
    let coldest = Infinity;
    let live = 0;
    for (let c = 0; c < present.length; c++) {
      const v = lastValue[c]!;
      if (!Number.isFinite(v)) continue;
      if (t - lastTime[c]! > CYLINDER_STALE_SEC) continue;
      live++;
      if (v > hottest) hottest = v;
      if (v < coldest) coldest = v;
    }
    // One cylinder says nothing about balance.
    if (live < 2) continue;
    const spread = hottest - coldest;
    spreadSum += spread;
    spreadCount++;
    if (spread > maxSpread) { maxSpread = spread; maxSpreadIdx = i; }
  }
  if (spreadCount === 0) return null;

  const hottest = cylinders.reduce((a, b) => (
    Number.isFinite(b.meanC) && (!Number.isFinite(a.meanC) || b.meanC > a.meanC) ? b : a
  ));

  return {
    cylinders,
    maxSpreadC: maxSpread,
    maxSpreadTimeSec: maxSpreadIdx >= 0 ? (timeSec[maxSpreadIdx] ?? null) : null,
    meanSpreadC: spreadSum / spreadCount,
    hottestRoleId: hottest.roleId,
    samples: spreadCount,
  };
}

/**
 * Fuel accounting from all three witnesses the export carries: the cumulative
 * litres counter, the integrated instantaneous flow, and the measured mass.
 */
export function fuelBudget(
  seriesByRole: Record<string, NumericSeries>,
  timeSec: NumericSeries,
): FuelBudget {
  const counter = seriesByRole.fuelUsedTotal;
  const flow = seriesByRole.fuelFlow;
  const fuelMass = seriesByRole.fuelMass;

  const counterFirst = firstFinite(counter);
  const counterLast = lastFinite(counter);
  const usedFromCounterL = Number.isFinite(counterFirst) && Number.isFinite(counterLast)
    ? counterLast - counterFirst
    : null;

  // NOT computed: integrating a litres-per-minute flow needs real elapsed
  // seconds, and this platform is keyed by row position (see xAxisMode.ts).
  // Integrating against rows would produce litre-minutes-per-row — a number
  // with no meaning that nonetheless looks like litres beside the counter it
  // is supposed to cross-check. The counter and the measured mass below both
  // need no clock at all, so the cross-check survives with two witnesses
  // instead of three.
  const usedFromFlowL = null;

  const massFirst = firstFinite(fuelMass);
  const massLast = lastFinite(fuelMass);
  const massDropKg = Number.isFinite(massFirst) && Number.isFinite(massLast)
    ? massFirst - massLast
    : null;

  const meanFlow = mean(flow);
  const meanFlowLPerMin = Number.isFinite(meanFlow) ? meanFlow : null;

  // Endurance is deliberately NOT derived from the remaining mass: that would
  // need a fuel density this module has no source for, and a guessed density
  // would turn into a number an operator might plan against.
  const enduranceAtMeanFlowMin = null;

  return {
    usedFromCounterL,
    usedFromFlowL,
    discrepancyL: null,
    massDropKg,
    meanFlowLPerMin,
    enduranceAtMeanFlowMin,
  };
}

export function massBalance(
  seriesByRole: Record<string, NumericSeries>,
): MassBalance | null {
  const massSeries = seriesByRole.uavMass;
  const cgSeries = seriesByRole.centreOfGravity;
  if (!massSeries || !cgSeries) return null;

  const massStartKg = firstFinite(massSeries);
  const massEndKg = lastFinite(massSeries);
  const cgStartM = firstFinite(cgSeries);
  const cgEndM = lastFinite(cgSeries);
  const cgExtent = extent(cgSeries);
  if (!Number.isFinite(massStartKg) || !Number.isFinite(cgStartM)) return null;

  return {
    massStartKg,
    massEndKg,
    massDropKg: massStartKg - massEndKg,
    cgStartM,
    cgEndM,
    cgMinM: cgExtent.min,
    cgMaxM: cgExtent.max,
    cgTravelM: cgExtent.max - cgExtent.min,
  };
}

/**
 * Wind, and its along-track component.
 *
 * Needs heading as well as the wind vector: a 30-knot wind matters completely
 * differently depending on whether the aircraft is flying into it. See
 * `WindAnalysis.meanHeadwindKt` for the direction convention this assumes.
 */
export function windAnalysis(
  seriesByRole: Record<string, NumericSeries>,
): WindAnalysis | null {
  const speed = seriesByRole.windSpeed;
  if (!speed) return null;
  const windExtent = extent(speed);
  if (windExtent.n === 0) return null;

  const direction = seriesByRole.windDirection;
  const heading = seriesByRole.heading;

  let meanHeadwindKt: number | null = null;
  let maxHeadwindKt: number | null = null;
  let maxTailwindKt: number | null = null;

  if (direction && heading) {
    const rows = Math.min(speed.length, direction.length, heading.length);
    let sum = 0;
    let count = 0;
    let maxHead = -Infinity;
    let minHead = Infinity;
    for (let i = 0; i < rows; i++) {
      const s = speed[i]!;
      const d = direction[i]!;
      const h = heading[i]!;
      if (!Number.isFinite(s) || !Number.isFinite(d) || !Number.isFinite(h)) continue;
      const component = s * Math.cos((d - h) * DEG_TO_RAD);
      sum += component;
      count++;
      if (component > maxHead) maxHead = component;
      if (component < minHead) minHead = component;
    }
    if (count > 0) {
      meanHeadwindKt = sum / count;
      maxHeadwindKt = maxHead;
      // A negative along-track component IS a tailwind; report it positive.
      maxTailwindKt = minHead < 0 ? -minHead : 0;
    }
  }

  const tas = mean(seriesByRole.tas);
  const gs = mean(seriesByRole.groundSpeed);

  return {
    meanWindKt: windExtent.mean,
    maxWindKt: windExtent.max,
    meanHeadwindKt,
    maxHeadwindKt,
    maxTailwindKt,
    meanTasKt: Number.isFinite(tas) ? tas : null,
    meanGroundSpeedKt: Number.isFinite(gs) ? gs : null,
  };
}

/** Above this many feet per minute the aircraft is climbing or descending
 * rather than holding altitude. Below it, instrument noise dominates. (The
 * reading is still feet per minute — it is a measured column, not something
 * derived from the axis.) */
const VERTICAL_THRESHOLD_FT_MIN = 150;
/** Climb rate is smoothed over this many samples before phases are cut, or the
 * sign flips constantly and the flight shatters into thousands of segments. */
const SMOOTHING_SAMPLES = 41;
/** Segments shorter than this many ROWS are absorbed into their neighbour. */
const MIN_SEGMENT_SEC = 100;

function phaseOf(rate: number): VerticalPhase {
  if (!Number.isFinite(rate)) return 'cruise';
  if (rate > VERTICAL_THRESHOLD_FT_MIN) return 'climb';
  if (rate < -VERTICAL_THRESHOLD_FT_MIN) return 'descent';
  return 'cruise';
}

/**
 * Climb / cruise / descent from the barometric climb rate.
 *
 * Deliberately NOT written into the bundle's `flightPhases`: that field's
 * labels are the generic "מצב טיסה 1/2/3" (see flightPhases.ts), which for a
 * climb would be actively misleading. These carry their own names and are shown
 * in the air-data tab instead.
 */
export function verticalProfile(
  seriesByRole: Record<string, NumericSeries>,
  timeSec: NumericSeries,
): VerticalProfile | null {
  const climbRate = seriesByRole.climbRate;
  if (!climbRate || climbRate.length === 0) return null;
  const rateExtent = extent(climbRate);
  if (rateExtent.n === 0) return null;

  const smoothed = movingAverage(climbRate, SMOOTHING_SAMPLES);
  const rows = Math.min(smoothed.length, timeSec.length);
  if (rows === 0) return null;

  const raw: VerticalPhaseSegment[] = [];
  let currentPhase = phaseOf(smoothed[0]!);
  let startIdx = 0;
  for (let i = 1; i < rows; i++) {
    const phase = phaseOf(smoothed[i]!);
    if (phase === currentPhase) continue;
    raw.push({
      phase: currentPhase,
      startIdx,
      endIdx: i - 1,
      startTimeSec: timeSec[startIdx]!,
      endTimeSec: timeSec[i - 1]!,
    });
    currentPhase = phase;
    startIdx = i;
  }
  raw.push({
    phase: currentPhase,
    startIdx,
    endIdx: rows - 1,
    startTimeSec: timeSec[startIdx]!,
    endTimeSec: timeSec[rows - 1]!,
  });

  // Absorb slivers into the previous segment, so a momentary dip through the
  // threshold does not read as a separate phase of flight.
  const segments: VerticalPhaseSegment[] = [];
  for (const segment of raw) {
    const previous = segments[segments.length - 1];
    const durationSec = segment.endTimeSec - segment.startTimeSec;
    if (previous && durationSec < MIN_SEGMENT_SEC) {
      previous.endIdx = segment.endIdx;
      previous.endTimeSec = segment.endTimeSec;
      continue;
    }
    segments.push({ ...segment });
  }

  let climbSec = 0;
  let cruiseSec = 0;
  let descentSec = 0;
  for (const segment of segments) {
    const d = segment.endTimeSec - segment.startTimeSec;
    if (segment.phase === 'climb') climbSec += d;
    else if (segment.phase === 'descent') descentSec += d;
    else cruiseSec += d;
  }

  return {
    segments,
    climbSec,
    cruiseSec,
    descentSec,
    maxClimbRateFtMin: rateExtent.max,
    maxDescentRateFtMin: rateExtent.min,
  };
}

/** Time of the maximum of a series, for the overview tiles. */
export function timeOfMax(
  values: NumericSeries | undefined,
  timeSec: NumericSeries,
): number | null {
  const idx = argMax(values);
  if (idx < 0) return null;
  const t = timeSec[idx];
  return Number.isFinite(t) ? t! : null;
}
