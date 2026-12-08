import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { AircraftDataset } from '../../lib/types';
import { TimeCursorChart, downsamplePairs, monotoneSmoothPairs } from './base';
import { formatClockTime, formatSeconds, formatTimestamp, isAbsoluteEpochSeconds } from '../../lib/geo/time';
import { useAircraftStore } from '../../features/aircraft/store';
import { findIndexAtOrBefore } from '../../lib/math/interpolate';
import { platformSmoothCharts } from '../../lib/satcomColumnNames';
import { MAX_INTERP_GAP_SEC } from '../../features/simulation/dataGaps';
import { useFlightSegment } from '../../features/simulation/flightSegments';

type Band = { min: number; max: number; color: string };

/** dd/MM HH:mm, local time — tick labels of a graph spanning days. */
function formatDayHour(sec: number): string {
  const d = new Date(sec * 1000);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Row range covering [t0+windowStartSec, t0+windowEndSec] within a flight's own raw.timeSec. */
function windowedIndexRange(
  timeSec: Float64Array, t0: number, windowStartSec: number, windowEndSec: number,
): [number, number] {
  let startIdx = findIndexAtOrBefore(timeSec, t0 + windowStartSec);
  if (startIdx < 0) startIdx = 0;
  let endIdx = findIndexAtOrBefore(timeSec, t0 + windowEndSec);
  if (endIdx < startIdx) endIdx = startIdx;
  return [startIdx, endIdx];
}

type Props = {
  aircraft: AircraftDataset;
  // Either a raw-column key from AircraftDataset.raw, a derived-column key,
  // or an extra-column key. We look them up in that order.
  field: string;
  label: string;
  color: string;
  unit?: string;
  yDomain?: [number, number];      // optional fixed Y axis
  thresholdBands?: Band[];         // optional shaded threshold zones
  height?: number;                 // default 120
};

/**
 * Renders a single-parameter time series with this flight's own playback cursor.
 * Clicking a point on the chart seeks just this flight there (see `TimeCursorChart`).
 * Looks up `field` in raw, then derived, then extras.
 *
 * Returns a small "no data" state if the field is all-NaN — common when a
 * source file didn't contain that column (after the flexible-schema import).
 */
export function SingleParamChart({
  aircraft, field, label, color, unit, yDomain, thresholdBands, height = 120,
}: Props) {
  const series = useMemo(() => {
    const raw = aircraft.raw as unknown as Record<string, Float64Array | Float32Array | string[] | undefined>;
    const derived = aircraft.derived as unknown as Record<string, Float32Array | Float64Array | undefined>;

    let arr: Float32Array | Float64Array | undefined;
    if (field in raw && (raw[field] instanceof Float32Array || raw[field] instanceof Float64Array)) {
      arr = raw[field] as Float32Array | Float64Array;
    } else if (field in derived && derived[field]) {
      arr = derived[field];
    } else if (aircraft.raw.extras[field]?.kind === 'numeric') {
      arr = (aircraft.raw.extras[field] as { values: Float64Array }).values;
    }
    return arr;
  }, [aircraft, field]);

  const hasData = useMemo(() => {
    if (!series) return false;
    // Quick scan for at least one finite value
    const step = Math.max(1, Math.floor(series.length / 50));
    for (let i = 0; i < series.length; i += step) {
      if (Number.isFinite(series[i])) return true;
    }
    return false;
  }, [series]);

  // ECharts' linear 'value' axis computes "nice" tick intervals from the raw magnitude of
  // the numbers; for absolute epoch seconds (~1.8e9) with a span of only minutes, that nice-
  // number math breaks down and produces a wildly wrong axis extent (chart renders blank).
  // A 'time' axis handles real calendar timestamps correctly — but it expects milliseconds,
  // so absolute data is scaled by 1000 going in and back out in the label/tooltip formatters.
  // Bare elapsed-seconds data (no calendar date) stays on the plain 'value' axis, unscaled.
  const isAbsolute = isAbsoluteEpochSeconds(aircraft.raw.timeSec[0]);
  const timeScale = isAbsolute ? 1000 : 1;

  // This flight's own time filter (elapsed seconds since its own start) — the chart shows
  // only the windowed sub-range, matching what's visible on the map/3D preview.
  const filterStartSec = useAircraftStore((s) => s.windowStartSec[aircraft.id] ?? 0);
  const filterEndSec = useAircraftStore((s) => s.windowEndSec[aircraft.id] ?? aircraft.meta.durationSec);
  // A file holding several flights of one terminal (platform2): only the
  // flight the timeline is in, within the time filter.
  const seg = useFlightSegment(aircraft);
  let windowStartSec = filterStartSec;
  let windowEndSec = filterEndSec;
  if (seg) {
    const s = seg.segments[seg.index];
    const a = Math.max(filterStartSec, s.startSec), b = Math.min(filterEndSec, s.endSec);
    [windowStartSec, windowEndSec] = a <= b ? [a, b] : [s.startSec, s.endSec];
  }

  // Mean of the currently windowed/plotted slice (not the whole file) — kept in sync
  // with the time filter so the reference line matches what's actually on screen.
  const avgValue = useMemo(() => {
    if (!series) return NaN;
    const r = aircraft.raw;
    const t0 = r.timeSec[0];
    const [startIdx, endIdx] = windowedIndexRange(r.timeSec, t0, windowStartSec, windowEndSec);
    let sum = 0;
    let count = 0;
    for (let i = startIdx; i <= endIdx; i++) {
      const v = series[i];
      if (Number.isFinite(v)) { sum += v; count++; }
    }
    return count > 0 ? sum / count : NaN;
  }, [series, aircraft, windowStartSec, windowEndSec]);

  const opt = useMemo<EChartsOption>(() => {
    if (!series) return {};
    const r = aircraft.raw;
    const t0 = r.timeSec[0];
    const [startIdx, endIdx] = windowedIndexRange(r.timeSec, t0, windowStartSec, windowEndSec);
    const timeWindow = r.timeSec.subarray(startIdx, endIdx + 1);
    const seriesWindow = series.subarray(startIdx, endIdx + 1);
    // Each flight's own absolute timestamps — not rescaled to a shared fleet window, so this
    // chart's axis naturally spans just this aircraft's own (windowed) recording.
    // Sparsely sampled platforms (platform2, ~30 s between readings): a smooth
    // curve through the samples, broken across a gap of more than 3 minutes
    // (as the map trail is) instead of a straight line across it.
    const smooth = platformSmoothCharts();
    const sampled = downsamplePairs(timeWindow, seriesWindow, 4000, smooth ? MAX_INTERP_GAP_SEC : Infinity)
      .map(([x, y]) => [x * timeScale, y] as [number, number]);
    const pairs = smooth ? monotoneSmoothPairs(sampled) : sampled;

    const markAreaData = thresholdBands?.map((b) => [
      { yAxis: Number.isFinite(b.min) ? b.min : -10000, itemStyle: { color: b.color } },
      { yAxis: Number.isFinite(b.max) ? b.max : 10000 },
    ] as [{ yAxis: number; itemStyle?: { color: string } }, { yAxis: number }]);

    // Longer than a day on screen: ticks carry the date, not only the clock time.
    const multiDay = isAbsolute && timeWindow.length > 1
      && timeWindow[timeWindow.length - 1] - timeWindow[0] > 86400;

    return {
      title: undefined, // title is rendered in the DOM above for more flexible styling
      grid: { left: 44, right: 10, top: 10, bottom: 22 },
      xAxis: {
        type: isAbsolute ? 'time' : 'value',
        axisLabel: {
          color: '#94a3b8', fontSize: 9,
          formatter: (v: number) => !isAbsolute ? formatSeconds(v)
            : multiDay ? formatDayHour(v / timeScale) : formatClockTime(v / timeScale),
        },
        splitLine: { lineStyle: { color: '#1f2937' } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: '#94a3b8', fontSize: 9 },
        splitLine: { lineStyle: { color: '#1f2937' } },
        min: yDomain?.[0],
        max: yDomain?.[1],
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        formatter: (params: any) => {
          const p = Array.isArray(params) ? params[0] : params;
          if (!p) return '';
          const [x, y] = p.value as [number, number];
          return `${formatTimestamp(Number(x) / timeScale)} · ${label}: ${Number(y).toFixed(2)}${unit ? ' ' + unit : ''}`;
        },
      },
      series: [
        {
          type: 'line',
          showSymbol: false,
          // Smoothed graphs are already curves through the readings, with their
          // gaps marked; ECharts' own thinning would drop those marks and draw
          // straight across the gaps, so it is left off for them.
          sampling: smooth ? undefined : 'lttb',
          data: pairs,
          lineStyle: { color, width: 1.5 },
          itemStyle: { color },
          markArea: markAreaData ? {
            silent: true,
            itemStyle: { opacity: 0.08 },
            data: markAreaData,
          } : undefined,
        },
      ],
    };
  }, [series, aircraft, color, label, unit, yDomain, thresholdBands, isAbsolute, timeScale, windowStartSec, windowEndSec]);

  return (
    <div className="single-param-chart">
      <div className="spc-header">
        <span className="spc-label">{label}</span>
        {unit && <span className="spc-unit">{unit}</span>}
      </div>
      {hasData ? (
        <TimeCursorChart
          option={opt}
          height={height}
          timeOrigin={aircraft.raw.timeSec[0]}
          timeScale={timeScale}
          getPlaybackSec={() => useAircraftStore.getState().playbackSec[aircraft.id] ?? 0}
          onSeek={(t) => useAircraftStore.getState().setAircraftPlayback(aircraft.id, t)}
          avgValue={avgValue}
        />
      ) : (
        <div className="spc-empty" style={{ height }}>
          no {field} data in this file
        </div>
      )}
    </div>
  );
}
