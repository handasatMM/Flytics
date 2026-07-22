/** Popout kind for the comms-channel charts. Altitude/speed aren't part of this
 * union — they're independently toggleable and tracked as a Set in
 * FlightDebriefView (see `profileMetrics`), so either can be shown alone or,
 * when both are on, combined into one dual-line chart. */
export type ChartKind = 'channel1' | 'channel2' | 'channel3' | null;

export type ProfileMetric = 'altitude' | 'speed';
