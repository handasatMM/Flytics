import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { SupernovaDataset } from '../../lib/types';
import { StaticChart, downsamplePairs } from '../../../components/charts/base';

type Props = { aircraft: SupernovaDataset };

export function ObstructionVsSignalChart({ aircraft }: Props) {
  const opt = useMemo<EChartsOption>(() => {
    const r = aircraft.raw;
    const pts = downsamplePairs(r.obstructions, r.signalQuality, 3000);
    return {
      title: { text: 'Obstructions vs signal quality', left: 0, textStyle: { color: '#cbd5e1', fontSize: 12 } },
      xAxis: {
        type: 'value',
        name: 'obstructions',
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#243243' } },
      },
      yAxis: {
        type: 'value',
        name: 'signal %',
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#243243' } },
      },
      series: [{
        type: 'scatter',
        symbolSize: 3,
        data: pts,
        itemStyle: { color: '#e67e22', opacity: 0.45 },
      }],
      tooltip: {
        trigger: 'item',
        formatter: (p: unknown) => {
          const pt = p as { value: [number, number] };
          return `obstruction ${pt.value[0].toFixed(2)} → signal ${pt.value[1].toFixed(1)}%`;
        },
      },
    } as EChartsOption;
  }, [aircraft]);

  return <StaticChart option={opt} height={220} />;
}
