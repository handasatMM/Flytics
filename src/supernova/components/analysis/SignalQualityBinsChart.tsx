import { useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import type { SupernovaDataset } from '../../lib/types';
import { StaticChart } from '../../../components/charts/base';
import { binnedAggregate, findPeak, concatFinite } from '../../../lib/analysis/stats';
import { useSupernovaAnalysisStore } from '../../features/analysis/store';

type Props = { aircraftList: SupernovaDataset[] };

const SIGNAL_LABEL: Record<string, string> = {
  signalQuality: 'Signal quality (%)',
  downloadMbps: 'Download (Mbps)',
  latencyMs: 'Latency (ms)',
};

/**
 * Mean signal metric vs altitude bins — highlights the altitude band with
 * best link quality. Toggle between the fleet mean and a per-aircraft
 * breakdown to spot whether one flight disagrees with the rest.
 */
export function SignalQualityBinsChart({ aircraftList }: Props) {
  const signal = useSupernovaAnalysisStore((s) => s.signal);
  const [perAircraft, setPerAircraft] = useState(false);

  const opt = useMemo<EChartsOption>(() => {
    const BIN_MIN = 0;
    const BIN_MAX = 15_000;
    const BIN_COUNT = 40;

    const pickSignal = (a: SupernovaDataset) => {
      if (signal === 'downloadMbps') return a.raw.downloadMbps;
      if (signal === 'latencyMs') return a.raw.latencyMs;
      return a.raw.signalQuality;
    };

    const allAlt = concatFinite(aircraftList.map((a) => a.raw.altitude));
    const allSig = concatFinite(aircraftList.map((a) => pickSignal(a)));
    const fleetBins = binnedAggregate(allAlt, allSig, { min: BIN_MIN, max: BIN_MAX, binCount: BIN_COUNT });
    const { peak, leftEdge, rightEdge } = findPeak(fleetBins);

    const series: EChartsOption['series'] = [];

    if (perAircraft) {
      for (const a of aircraftList) {
        const bins = binnedAggregate(a.raw.altitude, pickSignal(a), {
          min: BIN_MIN, max: BIN_MAX, binCount: BIN_COUNT,
        });
        series.push({
          name: a.label,
          type: 'line',
          smooth: true,
          showSymbol: false,
          data: bins.filter((b) => b.n > 0 && Number.isFinite(b.mean)).map((b) => [b.binCenter, b.mean]),
          lineStyle: { color: a.color, width: 2 },
        });
      }
    } else {
      series.push({
        name: 'Fleet mean',
        type: 'line',
        smooth: true,
        showSymbol: false,
        data: fleetBins
          .filter((b) => b.n > 0 && Number.isFinite(b.mean))
          .map((b) => [b.binCenter, b.mean]),
        lineStyle: { color: '#3498db', width: 2 },
      });
    }

    const markArea: EChartsOption['series'] = peak && leftEdge !== null && rightEdge !== null ? [{
      type: 'line',
      markArea: {
        silent: true,
        itemStyle: { color: 'rgba(46, 204, 113, 0.12)' },
        data: [[{ xAxis: leftEdge }, { xAxis: rightEdge }]],
      },
      data: [],
    }] : [];

    return {
      title: {
        text: `Mean ${SIGNAL_LABEL[signal] ?? signal} vs altitude`,
        left: 0,
        textStyle: { color: '#cbd5e1', fontSize: 12 },
      },
      grid: { left: 64, right: 16, top: 36, bottom: 32 },
      xAxis: {
        type: 'value',
        name: 'altitude (m)',
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#243243' } },
      },
      yAxis: {
        type: 'value',
        name: SIGNAL_LABEL[signal] ?? signal,
        nameLocation: 'middle',
        nameGap: 44,
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#243243' } },
      },
      tooltip: { trigger: 'axis' },
      series: [...series, ...markArea],
    } as EChartsOption;
  }, [aircraftList, perAircraft, signal]);

  return (
    <div>
      <label className="analysis-control" style={{ marginBottom: 8, display: 'inline-flex' }}>
        <input type="checkbox" checked={perAircraft} onChange={(e) => setPerAircraft(e.target.checked)} />
        <span>Per-aircraft breakdown</span>
      </label>
      <StaticChart option={opt} height={280} />
    </div>
  );
}
