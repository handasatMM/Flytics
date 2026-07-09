import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { AircraftDataset } from '../../lib/types';
import { StaticChart, downsamplePairs } from './base';

type Props = { aircraft: AircraftDataset };

export function RollImpactChart({ aircraft }: Props) {
  const opt = useMemo<EChartsOption>(() => {
    const r = aircraft.raw;
    const uav = downsamplePairs(r.roll, r.uavEsNo, 3000);
    const gdt = downsamplePairs(r.roll, r.gdtEsNo, 3000);
    return {
      title: { text: 'Roll vs signal quality', left: 0, textStyle: { color: '#cbd5e1', fontSize: 12 } },
      legend: { data: ['UAV Es/No', 'GDT Es/No'], textStyle: { color: '#cbd5e1' }, right: 0 },
      xAxis: { type: 'value', name: 'roll°', axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: '#243243' } } },
      yAxis: { type: 'value', name: 'dB', axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: '#243243' } } },
      // Banded background for roll color rules from PRD §9.
      visualMap: [],
      series: [
        { name: 'UAV Es/No', type: 'scatter', symbolSize: 3, data: uav,
          itemStyle: { color: '#3498db', opacity: 0.5 } },
        { name: 'GDT Es/No', type: 'scatter', symbolSize: 3, data: gdt,
          itemStyle: { color: '#2ecc71', opacity: 0.5 } },
      ],
      tooltip: { trigger: 'item', formatter: (p: any) => `roll ${p.value[0].toFixed(1)}° → ${p.value[1].toFixed(2)} dB` },
    };
  }, [aircraft]);

  return <StaticChart option={opt} />;
}
