import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { GroundComDataset } from '../../lib/types';
import { StaticChart, downsamplePairs } from '../../../components/charts/base';

type Props = { aircraft: GroundComDataset };

/** Forked from the base app's RollImpactChart.tsx — roll vs the two antenna
 * mismatch deltas instead of roll vs dB signal quality. */
export function RollImpactChart({ aircraft }: Props) {
  const opt = useMemo<EChartsOption>(() => {
    const r = aircraft.raw;
    const d = aircraft.derived;
    const elev = downsamplePairs(r.roll, d.elevationDeltaDeg, 3000);
    const az = downsamplePairs(r.roll, d.azimuthDeltaDeg, 3000);
    return {
      title: { text: 'Roll vs antenna mismatch', left: 0, textStyle: { color: '#cbd5e1', fontSize: 12 } },
      legend: { data: ['Elevation mismatch', 'Azimuth mismatch'], textStyle: { color: '#cbd5e1' }, right: 0 },
      xAxis: { type: 'value', name: 'roll°', axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: '#243243' } } },
      yAxis: { type: 'value', name: 'deg', axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: '#243243' } } },
      series: [
        { name: 'Elevation mismatch', type: 'scatter', symbolSize: 3, data: elev,
          itemStyle: { color: '#e74c3c', opacity: 0.5 } },
        { name: 'Azimuth mismatch', type: 'scatter', symbolSize: 3, data: az,
          itemStyle: { color: '#f59e0b', opacity: 0.5 } },
      ],
      tooltip: { trigger: 'item', formatter: (p: any) => `roll ${p.value[0].toFixed(1)}° → ${p.value[1].toFixed(2)}° mismatch` },
    };
  }, [aircraft]);

  return <StaticChart option={opt} />;
}
