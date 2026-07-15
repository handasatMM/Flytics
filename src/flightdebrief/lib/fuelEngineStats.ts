import type { FlightDebriefDataset } from './types';

/** Falls back to a generic tank size when the CSV doesn't report one. */
const DEFAULT_CAPACITY_L = 220;

export type FuelEngineStats = {
  capacityL: number;
  fuelAtTakeoffL: number;
  fuelAtLandingL: number;
};

export function fuelTankCapacityL(flight: FlightDebriefDataset): number {
  const arr = flight.raw.fuelCapacityLiters;
  for (let i = 0; i < arr.length; i++) {
    if (Number.isFinite(arr[i]) && arr[i] > 0) return arr[i];
  }
  return DEFAULT_CAPACITY_L;
}

export function computeFuelEngineStats(flight: FlightDebriefDataset): FuelEngineStats {
  const { fuelPercent } = flight.raw;
  const capacityL = fuelTankCapacityL(flight);
  const takeoffPct = fuelPercent.length ? fuelPercent[0] : 0;
  const landingPct = fuelPercent.length ? fuelPercent[fuelPercent.length - 1] : 0;
  return {
    capacityL,
    fuelAtTakeoffL: (takeoffPct / 100) * capacityL,
    fuelAtLandingL: (landingPct / 100) * capacityL,
  };
}

/**
 * Fuel consumption rate (L/hr) over time, as [timeMs, rate] pairs — a smoothed
 * centered derivative of the fuel level, since a raw sample-to-sample difference
 * is too noisy to read as a chart.
 */
export function computeFuelConsumptionSeries(flight: FlightDebriefDataset): [number, number][] {
  const { timeSec, fuelPercent } = flight.raw;
  const capacityL = fuelTankCapacityL(flight);
  const n = timeSec.length;
  const windowSec = 120;
  const out: [number, number][] = [];

  for (let i = 0; i < n; i++) {
    const t = timeSec[i];
    let lo = i, hi = i;
    while (lo > 0 && t - timeSec[lo - 1] < windowSec / 2) lo--;
    while (hi < n - 1 && timeSec[hi + 1] - t < windowSec / 2) hi++;
    const dtHr = (timeSec[hi] - timeSec[lo]) / 3600;
    if (dtHr <= 0) continue;
    const dLiters = ((fuelPercent[lo] - fuelPercent[hi]) / 100) * capacityL;
    out.push([t * 1000, Math.max(0, dLiters / dtHr)]);
  }
  return out;
}
