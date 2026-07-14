import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { SupernovaDataset } from '../../lib/types';
import { TimeCursorChart, downsamplePairs } from '../../../components/charts/base';
import { formatClockTime, formatSeconds, formatTimestamp, isAbsoluteEpochSeconds } from '../../../lib/geo/time';
import { useSupernovaStore } from '../../features/aircraft/store';
import { findIndexAtOrBefore } from '../../../lib/math/interpolate';

type Band = { min: number; max: number; color: string };

/** Row range covering [t0+windowStartSec, t0+windowEndSec] within an entity's own raw.timeSec. */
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
  aircraft: SupernovaDataset;
  field: string;
  label: string;
  color: string;
  unit?: string;
  yDomain?: [number, number];
  thresholdBands?: Band[];
  height?: number;
};

/**
 * Renders a single-parameter time series with this entity's own playback cursor.
 * Mirrors the satellite-comms app's SingleParamChart, reading Supernova's own raw
 * columns (numeric fields only — download/upload/latency/etc.) plus any extras.
 */
export function ParamChart({
  aircraft, field, label, color, unit, yDomain, thresholdBands, height = 120,
}: Props) {
  const series = useMemo(() => {
    const raw = aircraft.raw as unknown as Record<string, Float64Array | Float32Array | string[] | undefined>;
    let arr: Float32Array | Float64Array | undefined;
    if (field in raw && (raw[field] instanceof Float32Array || raw[field] instanceof Float64Array)) {
      arr = raw[field] as Float32Array | Float64Array;
    } else if (aircraft.raw.extras[field]?.kind === 'numeric') {
      arr = (aircraft.raw.extras[field] as { values: Float64Array }).values;
    }
    return arr;
  }, [aircraft, field]);

  const hasData = useMemo(() => {
    if (!series) return false;
    const step = Math.max(1, Math.floor(series.length / 50));
    for (let i = 0; i < series.length; i += step) {
      if (Number.isFinite(series[i])) return true;
    }
    return false;
  }, [series]);

  const isAbsolute = isAbsoluteEpochSeconds(aircraft.raw.timeSec[0]);
  const timeScale = isAbsolute ? 1000 : 1;

  const windowStartSec = useSupernovaStore((s) => s.windowStartSec[aircraft.id] ?? 0);
  const windowEndSec = useSupernovaStore((s) => s.windowEndSec[aircraft.id] ?? aircraft.meta.durationSec);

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
    const pairs = downsamplePairs(timeWindow, seriesWindow)
      .map(([x, y]) => [x * timeScale, y] as [number, number]);

    const markAreaData = thresholdBands?.map((b) => [
      { yAxis: Number.isFinite(b.min) ? b.min : -10000, itemStyle: { color: b.color } },
      { yAxis: Number.isFinite(b.max) ? b.max : 10000 },
    ] as [{ yAxis: number; itemStyle?: { color: string } }, { yAxis: number }]);

    return {
      title: undefined,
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
          getPlaybackSec={() => useSupernovaStore.getState().playbackSec[aircraft.id] ?? 0}
          onSeek={(t) => useSupernovaStore.getState().setAircraftPlayback(aircraft.id, t)}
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
