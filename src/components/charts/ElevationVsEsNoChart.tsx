import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { AircraftDataset } from '../../lib/types';
import { StaticChart, downsamplePairs } from './base';

type Props = { aircraft: AircraftDataset };

export function ElevationVsEsNoChart({ aircraft }: Props) {
  const opt = useMemo<EChartsOption>(() => {
    const r = aircraft.raw;
    const rx = downsamplePairs(r.antRxElevation, r.uavEsNo, 3000);
    const tx = downsamplePairs(r.antTxElevation, r.gdtEsNo, 3000);
    return {
      title: { text: 'Antenna elevation vs Es/No', left: 0, textStyle: { color: '#cbd5e1', fontSize: 12 } },
      legend: { data: ['RX elev → UAV Es/No', 'TX elev → GDT Es/No'], textStyle: { color: '#cbd5e1' }, right: 0 },
      xAxis: { type: 'value', name: 'elevation °', axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: '#243243' } } },
      yAxis: { type: 'value', name: 'dB', axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: '#243243' } } },
      series: [
        { name: 'RX elev → UAV Es/No', type: 'scatter', symbolSize: 3, data: rx,
          itemStyle: { color: '#3498db', opacity: 0.45 } },
        { name: 'TX elev → GDT Es/No', type: 'scatter', symbolSize: 3, data: tx,
          itemStyle: { color: '#9b59b6', opacity: 0.45 } },
      ],
    };
  }, [aircraft]);

  return <StaticChart option={opt} />;
}
