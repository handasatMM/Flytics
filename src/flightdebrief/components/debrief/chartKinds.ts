/** Altitude/speed are independently toggleable and tracked as a Set in
 * FlightDebriefView (see `profileMetrics`), so either can be shown alone or,
 * when both are on, combined into one dual-line chart. */
export type ProfileMetric = 'altitude' | 'speed';
