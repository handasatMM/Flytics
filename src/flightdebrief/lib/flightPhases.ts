export type FlightPhase = 1 | 2 | 3;

export type FlightPhaseSegment = {
  phase: FlightPhase;
  startIdx: number;
  endIdx: number;
  startTimeSec: number;
  endTimeSec: number;
};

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
