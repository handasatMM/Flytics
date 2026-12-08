import { useMemo } from 'react';
import { useAircraftStore } from '../aircraft/store';
import { platformChartsBySegment } from '../../lib/satcomColumnNames';
import type { AircraftDataset } from '../../lib/types';

/**
 * One terminal's file can hold several flights (platform2: the same
 * Terminal_Long_ID recorded over weeks). A silence longer than this starts a
 * new flight; shorter dropouts stay inside the flight (and are shown as a
 * break in its graphs, see MAX_INTERP_GAP_SEC).
 */
export const FLIGHT_GAP_SEC = 30 * 60;

/** A flight inside a file, in seconds since the file's first row. */
export type FlightSegment = { startSec: number; endSec: number };

export function flightSegments(timeSec: Float64Array, gapSec = FLIGHT_GAP_SEC): FlightSegment[] {
  const out: FlightSegment[] = [];
  const t0 = timeSec[0];
  let start = NaN;
  let prev = NaN;
  for (let i = 0; i < timeSec.length; i++) {
    const t = timeSec[i];
    if (!Number.isFinite(t)) continue;
    const e = t - t0;
    if (Number.isNaN(start)) start = e;
    else if (e - prev > gapSec) {
      out.push({ startSec: start, endSec: prev });
      start = e;
    }
    prev = e;
  }
  if (!Number.isNaN(start)) out.push({ startSec: start, endSec: prev });
  return out;
}

/** The flight at `sec`: the last one started by then (so between two flights,
 * the one that just ended — where the plane is shown), the first before any. */
export function segmentIndexAt(segments: FlightSegment[], sec: number): number {
  let lo = 0, hi = segments.length - 1, ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].startSec <= sec) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/**
 * The flight the shared timeline is in, for a platform whose graphs show one
 * flight at a time (platform2). Null elsewhere, or when the file holds a single
 * flight — the graphs then span the whole file, as before.
 */
export function useFlightSegment(aircraft: AircraftDataset): { segments: FlightSegment[]; index: number } | null {
  const on = platformChartsBySegment();
  const segments = useMemo(
    () => (on ? flightSegments(aircraft.raw.timeSec) : null),
    [aircraft, on],
  );
  const multi = !!segments && segments.length > 1;
  // Re-renders only when the timeline crosses into another flight.
  const index = useAircraftStore((s) =>
    multi ? segmentIndexAt(segments!, s.playbackSec[aircraft.id] ?? 0) : -1);
  return multi ? { segments: segments!, index } : null;
}
