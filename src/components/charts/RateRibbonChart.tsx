import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { AircraftDataset } from '../../lib/types';
import { TimeCursorChart } from './base';
import { formatClockTime, formatSeconds, formatTimestamp, isAbsoluteEpochSeconds } from '../../lib/geo/time';
import { useAircraftStore } from '../../features/aircraft/store';
import { findIndexAtOrBefore } from '../../lib/math/interpolate';

type Props = { aircraft: AircraftDataset };

// Deterministic color palette for categorical data rate values.
const PALETTE = [
  '#3498db', '#2ecc71', '#f1c40f', '#e67e22', '#9b59b6',
  '#1abc9c', '#e74c3c', '#34495e', '#95a5a6', '#16a085',
];

function colorForCategory(cat: string, index: number): string {
  if (!cat) return '#475569';
  return PALETTE[index % PALETTE.length];
}

export function RateRibbonChart({ aircraft }: Props) {
  // See SingleParamChart for why absolute epoch seconds need a 'time' axis (in ms) instead
  // of a plain 'value' axis — the latter's nice-tick math breaks down on huge numbers with
  // a tiny span and renders blank.
  const isAbsolute = isAbsoluteEpochSeconds(aircraft.raw.timeSec[0]);
  const timeScale = isAbsolute ? 1000 : 1;

  // This flight's own time filter (elapsed seconds since its own start) — the ribbon shows
  // only the windowed sub-range, matching what's visible on the map/3D preview.
  const windowStartSec = useAircraftStore((s) => s.windowStartSec[aircraft.id] ?? 0);
  const windowEndSec = useAircraftStore((s) => s.windowEndSec[aircraft.id] ?? aircraft.meta.durationSec);

  const opt = useMemo<EChartsOption>(() => {
    const r = aircraft.raw;
    const t0 = r.timeSec[0];
    let startIdx = findIndexAtOrBefore(r.timeSec, t0 + windowStartSec);
    if (startIdx < 0) startIdx = 0;
    let endIdx = findIndexAtOrBefore(r.timeSec, t0 + windowEndSec);
    if (endIdx < startIdx) endIdx = startIdx;
    const n = r.timeSec.length;
    if (n === 0) return {};

    // Run-length encode the categorical column so we draw one bar per segment, restricted
    // to this flight's own (windowed) time range.
    const segments: { start: number; end: number; cat: string; color: string }[] = [];
    const categories = new Map<string, number>();
    let runStart = r.timeSec[startIdx];
    let runCat = r.inboundDataRate[startIdx] ?? '';
    for (let i = startIdx + 1; i <= endIdx; i++) {
      const cat = r.inboundDataRate[i] ?? '';
      if (cat !== runCat) {
        if (!categories.has(runCat)) categories.set(runCat, categories.size);
        segments.push({
          start: runStart,
          end: r.timeSec[i],
          cat: runCat,
          color: colorForCategory(runCat, categories.get(runCat)!),
        });
        runStart = r.timeSec[i];
        runCat = cat;
      }
    }
    if (!categories.has(runCat)) categories.set(runCat, categories.size);
    segments.push({
      start: runStart,
      end: r.timeSec[endIdx],
      cat: runCat,
      color: colorForCategory(runCat, categories.get(runCat)!),
    });

    // ECharts custom series: one rectangle per segment.
    return {
      title: { text: 'Inbound data rate', left: 0, textStyle: { color: '#cbd5e1', fontSize: 12 } },
      grid: { left: 48, right: 16, top: 28, bottom: 48 },
      xAxis: {
        type: isAbsolute ? 'time' : 'value',
        axisLabel: {
          color: '#94a3b8',
          formatter: (v: number) => isAbsolute ? formatClockTime(v / timeScale) : formatSeconds(v),
        },
      },
      yAxis: {
        type: 'category',
        data: ['rate'],
        axisLabel: { color: '#94a3b8' },
        axisLine: { show: false },
        axisTick: { show: false },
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
              shape: {
                x: start[0],
                y: start[1] - height / 2,
                width: Math.max(1, end[0] - start[0]),
                height,
              },
              style: { fill: api.value(3) as unknown as string },
            };
          },
          encode: { x: [0, 1], y: 2, tooltip: [0, 1, 2] },
          // value[0]/[1] drive the rect's x position (scaled to match the axis's own
          // unit); start/end stay in plain seconds for the tooltip formatter.
          data: segments.map((s) => ({
            value: [s.start * timeScale, s.end * timeScale, 'rate', s.color],
            cat: s.cat,
            start: s.start,
            end: s.end,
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
      getPlaybackSec={() => useAircraftStore.getState().playbackSec[aircraft.id] ?? 0}
      onSeek={(t) => useAircraftStore.getState().setAircraftPlayback(aircraft.id, t)}
    />
  );
}
