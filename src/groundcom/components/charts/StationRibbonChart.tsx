import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { GroundComDataset } from '../../lib/types';
import { TimeCursorChart } from '../../../components/charts/base';
import { formatClockTime, formatSeconds, formatTimestamp, isAbsoluteEpochSeconds } from '../../../lib/geo/time';
import { useGroundComStore } from '../../features/aircraft/store';
import { findIndexAtOrBefore } from '../../../lib/math/interpolate';

type Props = { aircraft: GroundComDataset };

const PALETTE = [
  '#3498db', '#2ecc71', '#f1c40f', '#e67e22', '#9b59b6',
  '#1abc9c', '#e74c3c', '#34495e', '#95a5a6', '#16a085',
];

function colorForCategory(cat: string, index: number): string {
  if (!cat) return '#475569';
  return PALETTE[index % PALETTE.length];
}

/**
 * Forked from the base app's RateRibbonChart.tsx — same run-length-encoded
 * categorical ribbon, but for `gndStationCmd` (which ground tower the
 * aircraft was linked to) instead of `inboundDataRate`. A natural fit: both
 * are categorical strings that change in contiguous runs over the flight.
 */
export function StationRibbonChart({ aircraft }: Props) {
  const isAbsolute = isAbsoluteEpochSeconds(aircraft.raw.timeSec[0]);
  const timeScale = isAbsolute ? 1000 : 1;

  const windowStartSec = useGroundComStore((s) => s.windowStartSec[aircraft.id] ?? 0);
  const windowEndSec = useGroundComStore((s) => s.windowEndSec[aircraft.id] ?? aircraft.meta.durationSec);

  const opt = useMemo<EChartsOption>(() => {
    const r = aircraft.raw;
    const t0 = r.timeSec[0];
    let startIdx = findIndexAtOrBefore(r.timeSec, t0 + windowStartSec);
    if (startIdx < 0) startIdx = 0;
    let endIdx = findIndexAtOrBefore(r.timeSec, t0 + windowEndSec);
    if (endIdx < startIdx) endIdx = startIdx;
    const n = r.timeSec.length;
    if (n === 0) return {};

    const segments: { start: number; end: number; cat: string; color: string }[] = [];
    const categories = new Map<string, number>();
    let runStart = r.timeSec[startIdx];
    let runCat = r.gndStationCmd[startIdx] ?? '';
    for (let i = startIdx + 1; i <= endIdx; i++) {
      const cat = r.gndStationCmd[i] ?? '';
      if (cat !== runCat) {
        if (!categories.has(runCat)) categories.set(runCat, categories.size);
        segments.push({ start: runStart, end: r.timeSec[i], cat: runCat, color: colorForCategory(runCat, categories.get(runCat)!) });
        runStart = r.timeSec[i];
        runCat = cat;
      }
    }
    if (!categories.has(runCat)) categories.set(runCat, categories.size);
    segments.push({ start: runStart, end: r.timeSec[endIdx], cat: runCat, color: colorForCategory(runCat, categories.get(runCat)!) });

    return {
      title: { text: 'Linked ground station', left: 0, textStyle: { color: '#cbd5e1', fontSize: 12 } },
      grid: { left: 48, right: 16, top: 28, bottom: 48 },
      xAxis: {
        type: isAbsolute ? 'time' : 'value',
        axisLabel: {
          color: '#94a3b8',
          formatter: (v: number) => isAbsolute ? formatClockTime(v / timeScale) : formatSeconds(v),
        },
      },
      yAxis: {
        type: 'category', data: ['station'],
        axisLabel: { color: '#94a3b8' }, axisLine: { show: false }, axisTick: { show: false },
      },
      tooltip: {
        trigger: 'item',
        formatter: (p: any) => `${p.data.cat || '∅'} · ${formatTimestamp(p.data.start)} – ${formatTimestamp(p.data.end)}`,
      },
      series: [
        {
          type: 'custom',
          renderItem: (_params: any, api: any) => {
            const start = api.coord([api.value(0), 0]);
            const end = api.coord([api.value(1), 0]);
            const height = api.size([0, 1])[1] * 0.6;
            return {
              type: 'rect',
              shape: { x: start[0], y: start[1] - height / 2, width: Math.max(1, end[0] - start[0]), height },
              style: { fill: api.value(3) as unknown as string },
            };
          },
          encode: { x: [0, 1], y: 2, tooltip: [0, 1, 2] },
          data: segments.map((s) => ({
            value: [s.start * timeScale, s.end * timeScale, 'station', s.color],
            cat: s.cat, start: s.start, end: s.end,
            itemStyle: { color: s.color },
          })),
        },
      ],
    };
  }, [aircraft, isAbsolute, timeScale, windowStartSec, windowEndSec]);

  return (
    <TimeCursorChart
      option={opt}
      height={90}
      timeOrigin={aircraft.raw.timeSec[0]}
      timeScale={timeScale}
      getPlaybackSec={() => useGroundComStore.getState().playbackSec[aircraft.id] ?? 0}
      onSeek={(t) => useGroundComStore.getState().setAircraftPlayback(aircraft.id, t)}
    />
  );
}
