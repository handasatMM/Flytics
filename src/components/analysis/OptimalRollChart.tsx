import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { AircraftDataset } from '../../lib/types';
import { StaticChart } from '../charts/base';
import { binnedAggregate, findPeak, concatFinite } from '../../lib/analysis/stats';
import { useAnalysisStore } from '../../features/analysis/store';
type Props = {
  aircraftList: AircraftDataset[];
  /** When true, plot per-aircraft curves side-by-side; otherwise combine. */
  perAircraft?: boolean;
};

const SIGNAL_LABEL: Record<string, string> = {
  uavEsNo: 'UAV Es/No (dB)',
  gdtEsNo: 'GDT Es/No (dB)',
  gdtRssi: 'GDT RSSI (dBm)',
};

/**
 * "What's the optimal roll angle for the best signal quality?"
 *
 * We bin roll into 2° slices across [-45, 45], take the mean of the chosen
 * response signal per bin, and draw ±95% CI whiskers. The peak bin and the
 * span where the mean is within 3 dB of the peak are highlighted as the
 * recommended operating envelope.
 */
export function OptimalRollChart({ aircraftList, perAircraft = false }: Props) {
  const signal = useAnalysisStore((s) => s.signal);

  const opt = useMemo<EChartsOption>(() => {
    const BIN_MIN = -45, BIN_MAX = 45, BIN_COUNT = 45; // 2° bins

    const allRoll = concatFinite(aircraftList.map((a) => a.raw.roll));
    const allSig = concatFinite(aircraftList.map((a) => a.raw[signal as 'uavEsNo']));
    const fleetBins = binnedAggregate(allRoll, allSig, { min: BIN_MIN, max: BIN_MAX, binCount: BIN_COUNT });
    const found = findPeak(fleetBins);
    const { peak, leftEdge, rightEdge, dropDb } = found;

    const errorBarData: [number, number, number][] = fleetBins
      .filter((b) => b.n > 0 && Number.isFinite(b.mean))
      .map((b) => [b.binCenter, b.mean - (b.ci95 || 0), b.mean + (b.ci95 || 0)]);

    const series: EChartsOption['series'] = [];

    if (perAircraft) {
      for (const a of aircraftList) {
        const bins = binnedAggregate(a.raw.roll, a.raw[signal as 'uavEsNo'], {
          min: BIN_MIN, max: BIN_MAX, binCount: BIN_COUNT,
        });
        series.push({
          name: a.label,
          type: 'line',
          smooth: true,
          showSymbol: false,
          data: bins.filter((b) => b.n > 0 && Number.isFinite(b.mean)).map((b) => [b.binCenter, b.mean]),
          lineStyle: { color: a.color, width: 2 },
          itemStyle: { color: a.color },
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
        itemStyle: { color: '#3498db' },
      });
      series.push({
        name: '95% CI',
        type: 'custom',
        renderItem: (_params: any, api: any) => {
          const xy = api.coord([api.value(0), api.value(2)]);
          const xyLow = api.coord([api.value(0), api.value(1)]);
          return {
            type: 'group',
            children: [
              {
                type: 'line',
                shape: { x1: xy[0], y1: xy[1], x2: xyLow[0], y2: xyLow[1] },
                style: { stroke: '#3498db', lineWidth: 1, opacity: 0.5 },
              },
              {
                type: 'line',
                shape: { x1: xy[0] - 3, y1: xy[1], x2: xy[0] + 3, y2: xy[1] },
                style: { stroke: '#3498db', lineWidth: 1, opacity: 0.5 },
              },
              {
                type: 'line',
                shape: { x1: xyLow[0] - 3, y1: xyLow[1], x2: xyLow[0] + 3, y2: xyLow[1] },
                style: { stroke: '#3498db', lineWidth: 1, opacity: 0.5 },
              },
            ],
          };
        },
        data: errorBarData,
        z: 1,
      });
    }

    // Sample-count histogram on a secondary y-axis — so sparse bins are
    // visually de-emphasized and you can tell at a glance which angles the
    // aircraft actually spent time at.
    series.push({
      name: 'samples',
      type: 'bar',
      yAxisIndex: 1,
      data: fleetBins.map((b) => [b.binCenter, b.n]),
      itemStyle: { color: '#334155', opacity: 0.5 },
      barWidth: '95%',
      z: 0,
    });

    const markArea: any[] = [];
    if (leftEdge !== null && rightEdge !== null) {
      markArea.push([
        { xAxis: leftEdge, itemStyle: { color: 'rgba(39, 174, 96, 0.12)' } },
        { xAxis: rightEdge },
      ]);
    }

    const markLine: any[] = [];
    if (peak) {
      markLine.push({
        xAxis: peak.binCenter,
        label: {
          formatter: `peak ${peak.binCenter.toFixed(1)}°\n${peak.mean.toFixed(2)} dB`,
          color: '#4ade80',
          position: 'insideEndTop',
          fontSize: 11,
        },
        lineStyle: { color: '#4ade80', width: 1.5, type: 'dashed' },
      });
    }

    return {
      title: {
        text: `Optimal roll for best ${SIGNAL_LABEL[signal]}`,
        subtext: peak
          ? `Peak @ ${peak.binCenter.toFixed(1)}° → ${peak.mean.toFixed(2)} · Within −${dropDb} dB band: [${leftEdge?.toFixed(1)}°, ${rightEdge?.toFixed(1)}°]`
          : 'not enough samples to identify a peak',
        left: 0,
        textStyle: { color: '#cbd5e1', fontSize: 13 },
        subtextStyle: { color: '#94a3b8', fontSize: 11 },
      },
      legend: {
        data: perAircraft ? aircraftList.map((a) => a.label) : ['Fleet mean', '95% CI'],
        textStyle: { color: '#cbd5e1' },
        right: 0,
        top: 0,
      },
      xAxis: {
        type: 'value',
        name: 'roll°',
        min: BIN_MIN, max: BIN_MAX,
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#1f2937' } },
      },
      yAxis: [
        {
          type: 'value',
          name: SIGNAL_LABEL[signal],
          axisLabel: { color: '#94a3b8' },
          splitLine: { lineStyle: { color: '#1f2937' } },
        },
        {
          type: 'value',
          name: 'n',
          position: 'right',
          axisLabel: { color: '#475569', fontSize: 10 },
          splitLine: { show: false },
        },
      ],
      grid: { left: 50, right: 46, top: 56, bottom: 36 },
      series: [
        ...(series as any[]),
        ...(markArea.length || markLine.length
          ? [{
              type: 'line',
              data: [],
              markArea: markArea.length ? { silent: true, data: markArea } : undefined,
              markLine: markLine.length ? { silent: true, symbol: 'none', data: markLine } : undefined,
            } as any]
          : []),
      ],
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross' },
      },
    };
  }, [aircraftList, signal, perAircraft]);

  return <StaticChart option={opt} height={320} />;
}
