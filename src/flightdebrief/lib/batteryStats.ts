import type { FlightDebriefDataset } from './types';

export type BatteryStats = {
  initialV: number;
  finalV: number;
  minV: number;
  dropV: number;
  dropPct: number;
};

export function computeBatteryStats(flight: FlightDebriefDataset): BatteryStats {
  const v = flight.raw.batteryVoltage;
  let initialV = NaN, finalV = NaN, minV = Infinity;
  for (let i = 0; i < v.length; i++) {
    if (!Number.isFinite(v[i])) continue;
    if (!Number.isFinite(initialV)) initialV = v[i];
    finalV = v[i];
    if (v[i] < minV) minV = v[i];
  }
  if (!Number.isFinite(minV)) minV = 0;
  const dropV = Number.isFinite(initialV) && Number.isFinite(finalV) ? initialV - finalV : 0;
  const dropPct = Number.isFinite(initialV) && initialV !== 0 ? (dropV / initialV) * 100 : 0;
  return {
    initialV: Number.isFinite(initialV) ? initialV : 0,
    finalV: Number.isFinite(finalV) ? finalV : 0,
    minV,
    dropV,
    dropPct,
  };
}
