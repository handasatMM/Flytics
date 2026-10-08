/**
 * Shared chart styling for every Flight Debrief graph.
 *
 * Deliberately mirrors the telemetry module's `SingleParamChart` so the two
 * apps read as one product: same axis greys and 9px labels, same faint
 * gridlines, same 1.5px lttb-sampled lines, same tooltip line, and the same
 * dashed yellow average marker. Previously each debrief chart hand-rolled its
 * own grid/axis/series values, so no two of them matched each other or the
 * telemetry strips.
 *
 * Keep this file as the single source for those values — a chart that needs a
 * tweak should extend what it gets from here rather than re-declaring the
 * whole axis.
 */

import { formatClockTime } from '../../lib/geo/time';
import { formatXHeader, xAxisLabel, type XAxisMode } from './xAxisMode';

/** Matches telemetry's palette exactly. */
export const AXIS_LABEL_COLOR = '#94a3b8';
export const GRIDLINE_COLOR = '#1f2937';
export const AVG_LINE_COLOR = '#f1c40f';
export const AXIS_FONT_SIZE = 9;

/**
 * Series colors, in fixed slot order.
 *
 * The fixed order is the colour-vision-deficiency safety mechanism (see the
 * dataviz skill's palette notes) — slots are assigned by series position and
 * never re-sorted by value, so the same series keeps its colour as data
 * changes.
 */
export const SERIES_COLORS = [
  '#3987e5', '#008300', '#d55181', '#c98500',
  '#199e70', '#d95926', '#9085e9', '#e66767',
];

export function seriesColor(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length];
}

/** Debrief timestamps are always absolute epoch seconds, so the x-axis is a
 * `time` axis in MILLISECONDS — hence every series multiplies its x values by
 * 1000, matching telemetry's `timeScale` handling. */
export const TIME_SCALE = 1000;

/**
 * The x-axis. `hideOverlap` is what keeps a short flight's axis legible:
 * ECharts otherwise draws a tick per "nice" interval regardless of chart
 * width, which mashes the labels into an unreadable blur.
 */
export const timeAxis = (mode: XAxisMode = 'time') => (mode === 'index'
  // Keyed by row position rather than by clock (see xAxisMode.ts). A 'time'
  // axis would read these as epoch milliseconds and label row 12 as 1970; a
  // plain value axis is also the honest shape, since consecutive rows are
  // evenly spaced by construction.
  ? {
    type: 'value' as const,
    name: xAxisLabel(mode),
    nameLocation: 'middle' as const,
    nameGap: 20,
    nameTextStyle: { color: AXIS_LABEL_COLOR, fontSize: AXIS_FONT_SIZE },
    min: 'dataMin' as const,
    max: 'dataMax' as const,
    axisLabel: {
      color: AXIS_LABEL_COLOR,
      fontSize: AXIS_FONT_SIZE,
      hideOverlap: true,
      formatter: (v: number) => Math.round(v / TIME_SCALE).toLocaleString('he-IL'),
    },
    axisLine: { lineStyle: { color: GRIDLINE_COLOR } },
    splitLine: { lineStyle: { color: GRIDLINE_COLOR } },
  }
  : {
    type: 'time' as const,
    axisLabel: {
      color: AXIS_LABEL_COLOR,
      fontSize: AXIS_FONT_SIZE,
      hideOverlap: true,
      formatter: (v: number) => formatClockTime(v / TIME_SCALE),
    },
    axisLine: { lineStyle: { color: GRIDLINE_COLOR } },
    splitLine: { lineStyle: { color: GRIDLINE_COLOR } },
  });

export const valueAxis = (overrides: Record<string, unknown> = {}) => ({
  type: 'value' as const,
  axisLabel: { color: AXIS_LABEL_COLOR, fontSize: AXIS_FONT_SIZE },
  axisLine: { show: false },
  splitLine: { lineStyle: { color: GRIDLINE_COLOR } },
  ...overrides,
});

/** One plotted line, styled like a telemetry strip. */
export function lineSeries(spec: {
  name: string;
  color: string;
  data: [number, number][];
  yAxisIndex?: number;
}) {
  return {
    name: spec.name,
    type: 'line' as const,
    showSymbol: false,
    // Deliberately NOT sampling: 'lttb'. LTTB picks points that are
    // representative *of each series individually*, so two series over the
    // same timestamps keep different x positions. An axis-triggered tooltip
    // then only reports whichever series happens to have a surviving point
    // under the cursor - which showed up as a tooltip listing a random subset
    // of the plotted columns, and no tooltip at all across stretches where no
    // series kept one. Callers already thin their data through
    // downsamplePairs, so every series shares one x grid and the tooltip can
    // always speak for all of them.
    lineStyle: { color: spec.color, width: 1.5 },
    itemStyle: { color: spec.color },
    emphasis: { focus: 'series' as const },
    yAxisIndex: spec.yAxisIndex ?? 0,
    data: spec.data,
  };
}

/** Tooltip showing the full timestamp and every series at that instant. */
/**
 * A point in "relative" mode: [x, 0..100 within this series' own range, the
 * real value]. The third element is what the tooltip reports, so switching to
 * relative changes what the chart SHOWS without changing what it SAYS.
 */
export type RelativePoint = [number, number, number];

/** The axis every relative series shares. */
export const RELATIVE_AXIS_MAX = 100;

/**
 * Rescales a series to 0..100 of its own observed range.
 *
 * Without this, two series of different magnitude cannot be compared on one
 * axis at all: an RPM trace in the thousands and a 0/1 state flag plotted
 * together leave the flag as an invisible line along the bottom. Giving each
 * series its own axis is the other way out, and it is worse — two scales
 * invite reading a crossing between the lines as meaningful when it is an
 * artefact of the scaling. Rescaling both to their own range is honest about
 * what it is: shape compared with shape, with the real numbers still in the
 * tooltip.
 *
 * A series that never changes maps to the middle of the axis rather than to
 * 0 or 100, since neither "lowest" nor "highest" is true of a constant.
 */
export function toRelativePairs(pairs: [number, number][]): RelativePoint[] {
  let min = Infinity;
  let max = -Infinity;
  for (const [, value] of pairs) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (!Number.isFinite(min)) return pairs.map(([x, v]) => [x, NaN, v]);
  const span = max - min;
  return pairs.map(([x, value]) => {
    if (!Number.isFinite(value)) return [x, NaN, value];
    const scaled = span > 0 ? ((value - min) / span) * RELATIVE_AXIS_MAX : RELATIVE_AXIS_MAX / 2;
    return [x, scaled, value];
  });
}

/** The 0..100 axis relative mode plots against. */
export const relativeAxis = () => valueAxis({
  min: 0,
  max: RELATIVE_AXIS_MAX,
  name: 'יחסי %',
  nameTextStyle: { color: AXIS_LABEL_COLOR, fontSize: 9 },
  axisLabel: { color: AXIS_LABEL_COLOR, fontSize: AXIS_FONT_SIZE, formatter: (v: number) => `${v}%` },
});

export function multiSeriesTooltip(
  unitByName: Record<string, string | undefined>,
  mode: XAxisMode = 'time',
) {
  return {
    trigger: 'axis' as const,
    confine: true,
    // Mounted on <body> (fixed-position) instead of inside the chart's own
    // container div — otherwise a card with several plotted columns grows a
    // tooltip taller than the card, and the card's own `overflow: auto`
    // visually clips the rows that spill past its edge even though the
    // formatter below did build all of them.
    appendTo: () => document.body,
    axisPointer: { type: 'line' as const, lineStyle: { color: AXIS_LABEL_COLOR } },
    formatter: (params: unknown) => {
      const list = (Array.isArray(params) ? params : [params]) as {
        value?: [number, number] | RelativePoint;
        seriesName?: string; color?: string; axisValue?: number;
      }[];
      if (!list.length) return '';
      // axisValue is set even where a series has no reading, so the header
      // survives a gap that would leave every value non-finite.
      const stamp = list.find((p) => p.value)?.value?.[0] ?? list[0].axisValue;
      if (stamp === undefined || stamp === null) return '';
      const header = formatXHeader(mode, Number(stamp) / TIME_SCALE);
      // Every plotted series gets a row, every time - including the ones with
      // no reading at this instant. Dropping those made the tooltip look like
      // it was answering a different question than the one the chart asked,
      // and left a stretch of missing data with no tooltip at all.
      const rows = list.map((p) => {
        // In relative mode the plotted height is a percentage of the series'
        // own range; the third element carries what was actually measured, and
        // that is what the tooltip must report. Plain pairs have no third
        // element, so this falls through to the plotted value unchanged.
        const raw = p.value?.[2] ?? p.value?.[1];
        const has = raw !== undefined && Number.isFinite(Number(raw));
        const unit = unitByName[p.seriesName ?? ''];
        const dot = `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;`
          + `background:${p.color};margin-inline-end:6px"></span>`;
        const shown = has
          ? `<b>${Number(raw).toFixed(2)}</b>${unit ? ' ' + unit : ''}`
          : `<span style="opacity:.55">אין נתונים</span>`;
        return `${dot}${p.seriesName}: ${shown}`;
      });
      return [header, ...rows].join('<br/>');
    },
  };
}

/**
 * Dashed reference line at a series' mean, matching telemetry's avg marker.
 * Attach to the series it describes; returns undefined for a non-finite mean
 * so a series with no data doesn't get a line at zero.
 */
export function avgMarkLine(value: number, label = 'ממוצע') {
  if (!Number.isFinite(value)) return undefined;
  return {
    silent: true,
    symbol: ['none', 'none'] as [string, string],
    animation: false,
    data: [{
      yAxis: value,
      lineStyle: { color: AVG_LINE_COLOR, width: 1, type: 'dashed' as const, opacity: 0.65 },
      label: {
        show: true,
        formatter: `${label} ${value.toFixed(2)}`,
        color: AVG_LINE_COLOR,
        fontSize: AXIS_FONT_SIZE,
        position: 'insideEndTop' as const,
      },
    }],
  };
}

/** Selection color for the personal dashboard's "you clicked this moment"
 * marker ON THE MAP. The matching line on the graphs is deliberately NOT this
 * colour — see selectionMarkLine below — but a white dot would vanish against
 * a light basemap, so the map keeps the blue. */
export const SELECTION_COLOR = '#38bdf8';

/**
 * Vertical marker at one specific instant, for the personal dashboard's
 * click-to-filter: clicking a point on a graph or the map picks one moment,
 * and every card (including this line on every other graph) reflects it.
 * Returns undefined when there's nothing selected, so callers can spread it
 * away with no special-casing.
 */
export function selectionMarkLine(timeMs: number | null) {
  if (timeMs === null || !Number.isFinite(timeMs)) return undefined;
  return {
    silent: true,
    symbol: ['none', 'none'] as [string, string],
    animation: false,
    data: [{
      xAxis: timeMs,
      // The same hairline the satcom and Supernova charts use for their time
      // cursor (see components/charts/base.tsx): plain white, 1px, slightly
      // translucent, and no label. It used to be a heavier blue line carrying
      // a "רגע נבחר" caption, which fought the data for attention and made
      // this module's charts look unlike every other chart in the app.
      lineStyle: { color: '#ffffff', width: 1, type: 'solid' as const, opacity: 0.75 },
      label: { show: false },
    }],
  };
}

/** Below this relative spread a series counts as effectively constant. */
const FLAT_SERIES_RATIO = 0.01;

/**
 * Explicit y-axis bounds for a series that barely varies, or `{}` to let
 * ECharts' own `scale` handle a normal one.
 *
 * `scale: true` asks ECharts to fit the axis to the data, which is right until
 * the data is nearly constant: a fuel-rate series sitting at 74.58 got an axis
 * spanning 74.580–74.581, and the last digits of floating-point noise were
 * stretched across the full chart height. It read as violent oscillation when
 * the real story was "this barely moved". Padding the axis around the value
 * instead renders it as what it is — a flat line.
 */
export function axisBoundsFor(values: ArrayLike<number>): { min?: number; max?: number } {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min)) return {};

  const magnitude = Math.max(Math.abs(min), Math.abs(max));
  if (magnitude === 0) return { min: -1, max: 1 };
  if ((max - min) / magnitude >= FLAT_SERIES_RATIO) return {};

  const mid = (min + max) / 2;
  const pad = Math.max(magnitude * 0.05, Number.EPSILON);
  // Snapped outward to a round step, so the axis reads "71 … 79" rather than
  // printing the raw padded float ("78.30957336082781") as a tick label.
  const step = Math.pow(10, Math.floor(Math.log10(pad)));
  if (!Number.isFinite(step) || step <= 0) return { min: mid - pad, max: mid + pad };
  return {
    min: Math.floor((mid - pad) / step) * step,
    max: Math.ceil((mid + pad) / step) * step,
  };
}

export function meanOf(values: ArrayLike<number>): number {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (Number.isFinite(v)) { sum += v; count++; }
  }
  return count > 0 ? sum / count : NaN;
}

/** Grid insets. `legendRows` reserves room under the plot for a wrapped legend. */
export function chartGrid(legendRows = 0) {
  return {
    left: 44,
    right: 14,
    top: 12,
    bottom: 22 + legendRows * 18,
    containLabel: true,
  };
}
