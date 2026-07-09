import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { AircraftDataset } from '../../lib/types';
import { TimeCursorChart } from './base';
import { useSimStore } from '../../features/simulation/store';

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
  const minT = useSimStore((s) => s.minTimeSec);

  const opt = useMemo<EChartsOption>(() => {
    const r = aircraft.raw;
    const n = r.timeSec.length;
    if (n === 0) return {};

    // Run-length encode the categorical column so we draw one bar per segment.
    const segments: { start: number; end: number; cat: string; color: string }[] = [];
    const categories = new Map<string, number>();
    let runStart = r.timeSec[0] - minT;
    let runCat = r.inboundDataRate[0] ?? '';
    for (let i = 1; i < n; i++) {
      const cat = r.inboundDataRate[i] ?? '';
      if (cat !== runCat) {
        if (!categories.has(runCat)) categories.set(runCat, categories.size);
        segments.push({
          start: runStart,
          end: r.timeSec[i] - minT,
          cat: runCat,
          color: colorForCategory(runCat, categories.get(runCat)!),
        });
        runStart = r.timeSec[i] - minT;
        runCat = cat;
      }
    }
    if (!categories.has(runCat)) categories.set(runCat, categories.size);
    segments.push({
      start: runStart,
      end: r.timeSec[n - 1] - minT,
      cat: runCat,
      color: colorForCategory(runCat, categories.get(runCat)!),
    });

    // ECharts custom series: one rectangle per segment.
    return {
      title: { text: 'Inbound data rate', left: 0, textStyle: { color: '#cbd5e1', fontSize: 12 } },
      grid: { left: 48, right: 16, top: 28, bottom: 48 },
      xAxis: { type: 'value', name: 's', axisLabel: { color: '#94a3b8' } },
      yAxis: {
        type: 'category',
        data: ['rate'],
        axisLabel: { color: '#94a3b8' },
        axisLine: { show: false },
        axisTick: { show: false },
      },
      tooltip: {
        trigger: 'item',
        formatter: (p: any) => `${p.data.cat || '∅'} · ${p.data.start.toFixed(0)}–${p.data.end.toFixed(0)}s`,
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
          data: segments.map((s) => ({
            value: [s.start, s.end, 'rate', s.color],
            cat: s.cat,
            start: s.start,
            end: s.end,
            itemStyle: { color: s.color },
          })),
        },
      ],
    };
  }, [aircraft, minT]);

  return <TimeCursorChart option={opt} height={90} />;
}
