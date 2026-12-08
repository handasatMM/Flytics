import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { AircraftDataset } from '../../lib/types';
import { StaticChart, downsamplePairs } from './base';
import { roleLabel } from '../../lib/analysis/fields';

type Props = { aircraft: AircraftDataset };

export function TurnCorrelationChart({ aircraft }: Props) {
  const opt = useMemo<EChartsOption>(() => {
    const d = aircraft.derived;
    const r = aircraft.raw;
    const uav = downsamplePairs(d.headingRateDegPerSec, r.uavEsNo, 3000);
    const gdt = downsamplePairs(d.headingRateDegPerSec, r.gdtEsNo, 3000);
    const uavName = roleLabel('uavEsNo', 'UAV Es/No');
    const gdtName = roleLabel('gdtEsNo', 'GDT Es/No');
    return {
      title: { text: 'Turn rate vs signal quality', left: 0, textStyle: { color: '#cbd5e1', fontSize: 12 } },
      legend: { data: [uavName, gdtName], textStyle: { color: '#cbd5e1' }, right: 0 },
      xAxis: { type: 'value', name: '°/s', axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: '#243243' } } },
      yAxis: { type: 'value', name: 'dB', axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: '#243243' } } },
      series: [
        { name: uavName, type: 'scatter', symbolSize: 3, data: uav,
          itemStyle: { color: '#3498db', opacity: 0.4 } },
        { name: gdtName, type: 'scatter', symbolSize: 3, data: gdt,
          itemStyle: { color: '#2ecc71', opacity: 0.4 } },
      ],
      tooltip: { trigger: 'item', formatter: (p: any) => `${p.value[0].toFixed(2)}°/s → ${p.value[1].toFixed(2)} dB` },
    };
  }, [aircraft]);

  return <StaticChart option={opt} />;
}
