/** Altitude/speed are independently toggleable and tracked as a Set in
 * FlightDebriefView (see `profileMetrics`), so either can be shown alone or,
 * when both are on, combined into one dual-line chart. */
export type ProfileMetric = 'altitude' | 'speed';

/**
 * Every metric with a stat tile that opens the pop-out graph.
 *
 * `fuel` (level remaining) is shared by two tiles — fuel used and fuel at
 * landing — because both are readings taken off the same curve: the used
 * figure is its max-minus-min, the landing figure a point on it. Clicking
 * either therefore lights up both, which is accurate rather than a glitch.
 * `fuelRate` is the separate consumption-rate series.
 */
export type ChartMetric = ProfileMetric | 'battery' | 'fuel' | 'fuelRate';
