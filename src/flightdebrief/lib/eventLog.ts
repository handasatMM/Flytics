import { computeDisconnectionEvents } from '../../lib/analysis/disconnections';
import { DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD } from './commsConfig';
import type { FlightDebriefDataset } from './types';

export type EventLogSeverity = 'normal' | 'critical';

export type EventLogRow = {
  timeSec: number;
  durationSec?: number;
  label: string;
  severity: EventLogSeverity;
};

const TRUTHY = new Set(['true', '1', 'yes']);

/** Run-length-encodes a boolean-ish string column into contiguous true-runs. */
function computeBooleanRuns(flags: string[], timeSec: Float64Array): { timeSec: number; endTimeSec: number }[] {
  const runs: { timeSec: number; endTimeSec: number }[] = [];
  let current: { timeSec: number; endTimeSec: number } | null = null;
  for (let i = 0; i < flags.length; i++) {
    const isTrue = TRUTHY.has((flags[i] ?? '').trim().toLowerCase());
    if (isTrue) {
      if (!current) {
        current = { timeSec: timeSec[i], endTimeSec: timeSec[i] };
        runs.push(current);
      } else {
        current.endTimeSec = timeSec[i];
      }
    } else {
      current = null;
    }
  }
  return runs;
}

/**
 * Discrete event log derived generically from the continuous telemetry channels
 * this app already has — no dedicated "events" column exists (or is needed) for
 * takeoff/landing/disconnect/gps-blockage/extremes, they're all detectable directly.
 * Component faults and pilot control-input events aren't included: there's no real
 * data source for either yet (that's what the components tab's own schema will add).
 */
export function computeEventLog(flight: FlightDebriefDataset): EventLogRow[] {
  const { timeSec, altitude, channel1Quality, gpsBlocked, lat, lon } = flight.raw;
  const n = timeSec.length;
  if (n === 0) return [];

  const rows: EventLogRow[] = [];
  rows.push({ timeSec: timeSec[0], label: 'המראה', severity: 'normal' });
  rows.push({ timeSec: timeSec[n - 1], label: 'נחיתה', severity: 'normal' });

  let maxAltIdx = 0, minQualityIdx = 0;
  for (let i = 1; i < n; i++) {
    if (altitude[i] > altitude[maxAltIdx]) maxAltIdx = i;
    if (Number.isFinite(channel1Quality[i]) && channel1Quality[i] < channel1Quality[minQualityIdx]) minQualityIdx = i;
  }
  rows.push({ timeSec: timeSec[maxAltIdx], label: 'גובה מקסימלי', severity: 'normal' });
  rows.push({ timeSec: timeSec[minQualityIdx], label: 'איכות תקשורת הכי נמוכה', severity: 'normal' });

  for (const ev of computeDisconnectionEvents(channel1Quality, lat, lon, timeSec, DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD)) {
    rows.push({ timeSec: ev.timeSec, durationSec: ev.endTimeSec - ev.timeSec, label: 'ניתוק תקשורת', severity: 'normal' });
  }
  for (const run of computeBooleanRuns(gpsBlocked, timeSec)) {
    rows.push({ timeSec: run.timeSec, durationSec: run.endTimeSec - run.timeSec, label: 'חסימת GPS', severity: 'critical' });
  }

  return rows.sort((a, b) => a.timeSec - b.timeSec);
}
