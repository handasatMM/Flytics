export type FlightPhase = 1 | 2 | 3;

export type FlightPhaseSegment = {
  phase: FlightPhase;
  startIdx: number;
  endIdx: number;
  startTimeSec: number;
  endTimeSec: number;
};

/**
 * Generic climb / cruise / descent split from an altitude series — no dedicated
 * "phase" column exists in the schema, so phase 1 (climb) ends at the first point
 * reaching 90% of the flight's max altitude, phase 3 (descent) starts at the last
 * such point, and everything between is phase 2 (cruise).
 */
export function computeFlightPhaseSegments(altitude: Float64Array, timeSec: Float64Array): FlightPhaseSegment[] {
  const n = altitude.length;
  if (n === 0) return [];

  let maxAlt = -Infinity;
  for (let i = 0; i < n; i++) if (altitude[i] > maxAlt) maxAlt = altitude[i];
  const threshold = maxAlt * 0.9;

  let climbEndIdx = n - 1;
  for (let i = 0; i < n; i++) {
    if (altitude[i] >= threshold) { climbEndIdx = i; break; }
  }
  let descentStartIdx = 0;
  for (let i = n - 1; i >= 0; i--) {
    if (altitude[i] >= threshold) { descentStartIdx = i; break; }
  }
  if (descentStartIdx < climbEndIdx) descentStartIdx = climbEndIdx;

  const segments: FlightPhaseSegment[] = [];
  segments.push({ phase: 1, startIdx: 0, endIdx: climbEndIdx, startTimeSec: timeSec[0], endTimeSec: timeSec[climbEndIdx] });
  if (descentStartIdx > climbEndIdx) {
    segments.push({
      phase: 2, startIdx: climbEndIdx, endIdx: descentStartIdx,
      startTimeSec: timeSec[climbEndIdx], endTimeSec: timeSec[descentStartIdx],
    });
  }
  segments.push({
    phase: 3, startIdx: descentStartIdx, endIdx: n - 1,
    startTimeSec: timeSec[descentStartIdx], endTimeSec: timeSec[n - 1],
  });
  return segments;
}

export const PHASE_COLORS: Record<FlightPhase, string> = {
  1: '#2ecc71',
  2: '#f1c40f',
  3: '#3498db',
};

export const PHASE_LABELS: Record<FlightPhase, string> = {
  1: 'מצב טיסה 1',
  2: 'מצב טיסה 2',
  3: 'מצב טיסה 3',
};
