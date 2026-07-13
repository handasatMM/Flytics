import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { AircraftDataset } from '../../lib/types';
import { TimeCursorChart, downsamplePairs } from './base';
import { formatClockTime, formatSeconds, formatTimestamp, isAbsoluteEpochSeconds } from '../../lib/geo/time';

type Band = { min: number; max: number; color: string };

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
 * Renders a single-parameter time series with the global playback cursor.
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

  const opt = useMemo<EChartsOption>(() => {
    if (!series) return {};
    const r = aircraft.raw;
    // Each flight's own absolute timestamps — not rescaled to a shared fleet window, so this
    // chart's axis naturally spans just this aircraft's own recording.
    const pairs = downsamplePairs(r.timeSec, series)
      .map(([x, y]) => [x * timeScale, y] as [number, number]);

    const markAreaData = thresholdBands?.map((b) => [
      { yAxis: Number.isFinite(b.min) ? b.min : -10000, itemStyle: { color: b.color } },
      { yAxis: Number.isFinite(b.max) ? b.max : 10000 },
    ] as [{ yAxis: number; itemStyle?: { color: string } }, { yAxis: number }]);

    return {
      title: undefined, // title is rendered in the DOM above for more flexible styling
      grid: { left: 44, right: 10, top: 10, bottom: 22 },
      xAxis: {
        type: isAbsolute ? 'time' : 'value',
        axisLabel: {
          color: '#94a3b8', fontSize: 9,
          formatter: (v: number) => isAbsolute ? formatClockTime(v / timeScale) : formatSeconds(v),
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
          sampling: 'lttb',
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
  }, [series, aircraft, color, label, unit, yDomain, thresholdBands, isAbsolute, timeScale]);

  return (
    <div className="single-param-chart">
      <div className="spc-header">
        <span className="spc-label">{label}</span>
        {unit && <span className="spc-unit">{unit}</span>}
      </div>
      {hasData ? (
        <TimeCursorChart option={opt} height={height} timeOrigin={aircraft.raw.timeSec[0]} timeScale={timeScale} />
      ) : (
        <div className="spc-empty" style={{ height }}>
          no {field} data in this file
        </div>
      )}
    </div>
  );
}
