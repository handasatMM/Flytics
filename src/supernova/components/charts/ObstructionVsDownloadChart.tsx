import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { SupernovaDataset } from '../../lib/types';
import { StaticChart, downsamplePairs } from '../../../components/charts/base';
import { pearson } from '../../../lib/analysis/stats';

type Props = { aircraft: SupernovaDataset };

export function ObstructionVsDownloadChart({ aircraft }: Props) {
  const opt = useMemo<EChartsOption>(() => {
    const r = aircraft.raw;
    const pts = downsamplePairs(r.obstructions, r.downloadMbps, 3000);
    const corr = pearson(r.obstructions, r.downloadMbps);
    const rLabel = Number.isFinite(corr) ? ` · r = ${corr.toFixed(3)}` : '';

    return {
      title: {
        text: `Obstructions vs download${rLabel}`,
        left: 0,
        textStyle: { color: '#cbd5e1', fontSize: 12 },
      },
      xAxis: {
        type: 'value',
        name: 'obstructions',
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#243243' } },
      },
      yAxis: {
        type: 'value',
        name: 'Mbps',
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#243243' } },
      },
      series: [{
        type: 'scatter',
        symbolSize: 3,
        data: pts,
        itemStyle: { color: '#3498db', opacity: 0.45 },
      }],
      tooltip: {
        trigger: 'item',
        formatter: (p: unknown) => {
          const pt = p as { value: [number, number] };
          return `obstruction ${pt.value[0].toFixed(2)} → download ${pt.value[1].toFixed(2)} Mbps`;
        },
      },
    } as EChartsOption;
  }, [aircraft]);

  return <StaticChart option={opt} height={220} />;
}
