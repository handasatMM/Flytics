/**
 * Shared time-axis config for every flight-debrief chart (popout + inline tab
 * charts). `hideOverlap` is what actually fixes illegible x-axes — ECharts by
 * default tries to draw a tick for every "nice" time interval regardless of
 * how narrow the chart is, which is what produces a mashed-together blur of
 * text on a short flight with many samples. This isn't in the shared
 * `components/charts/base.tsx` on purpose — that file is used by other
 * modules (Supernova etc.), and this fix is scoped to flight-debrief only.
 */
export const TIME_AXIS: { type: 'time'; axisLabel: { hideOverlap: true } } = {
  type: 'time',
  axisLabel: { hideOverlap: true },
};
