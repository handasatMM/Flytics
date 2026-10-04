import { FLIGHT_MODE_SERIES } from './palette';

export type FlightPhase = 1 | 2 | 3;

export type FlightPhaseSegment = {
  phase: FlightPhase;
  startIdx: number;
  endIdx: number;
  startTimeSec: number;
  endTimeSec: number;
};

/* The first three categorical slots (see lib/palette.ts). There are exactly
 * three phases and they are drawn as scattered points on the map, which is the
 * all-pairs case — those three slots are the ones that clear every check with
 * every pair on screen at once (worst CVD ΔE 9.4, normal-vision ΔE 20.9).
 * They also no longer repeat the link-quality green and yellow. */
export const PHASE_COLORS: Record<FlightPhase, string> = {
  1: FLIGHT_MODE_SERIES[0], // blue
  2: FLIGHT_MODE_SERIES[1], // orange
  3: FLIGHT_MODE_SERIES[2], // aqua
};

export const PHASE_LABELS: Record<FlightPhase, string> = {
  1: 'מצב טיסה 1',
  2: 'מצב טיסה 2',
  3: 'מצב טיסה 3',
};
