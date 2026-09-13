import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { GroundComDataset } from '../../lib/types';
import { StaticChart, downsamplePairs } from '../../../components/charts/base';

type Props = { aircraft: GroundComDataset };

/** Forked from the base app's ElevationVsEsNoChart.tsx — this is the biggest
 * rework of the five ported charts (see the research that went into this
 * fork): satcom correlated antenna elevation against a dB signal-quality
 * metric that has no groundcom equivalent, so this instead directly compares
 * the ground tower's and the aircraft's own reported elevation against each
 * other — a perfectly-aligned pair would sit on the y=x diagonal. */
export function ElevationComparisonChart({ aircraft }: Props) {
  const opt = useMemo<EChartsOption>(() => {
    const r = aircraft.raw;
    const points = downsamplePairs(r.gndAntennaElevation, r.adtAntennaElevationCmd, 3000);
    return {
      title: { text: 'Ground vs aircraft antenna elevation', left: 0, textStyle: { color: '#cbd5e1', fontSize: 12 } },
      xAxis: { type: 'value', name: 'ground elev °', min: 0, max: 90, axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: '#243243' } } },
      yAxis: { type: 'value', name: 'aircraft elev °', min: 0, max: 90, axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: '#243243' } } },
      series: [
        {
          name: 'perfect alignment', type: 'line', showSymbol: false, silent: true,
          data: [[0, 0], [90, 90]], lineStyle: { color: '#475569', type: 'dashed', width: 1 },
        },
        {
          name: 'samples', type: 'scatter', symbolSize: 3, data: points,
          itemStyle: { color: '#22d3ee', opacity: 0.5 },
        },
      ],
      tooltip: { trigger: 'item', formatter: (p: any) => `ground ${p.value[0].toFixed(1)}° · aircraft ${p.value[1].toFixed(1)}°` },
    };
  }, [aircraft]);

  return <StaticChart option={opt} />;
}
