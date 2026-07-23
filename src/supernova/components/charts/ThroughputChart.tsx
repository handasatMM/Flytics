import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { SupernovaDataset } from '../../lib/types';
import { TimeCursorChart, downsamplePairs } from '../../../components/charts/base';
import { formatClockTime, formatSeconds, isAbsoluteEpochSeconds } from '../../../lib/geo/time';
import { useSupernovaStore } from '../../features/aircraft/store';
import { findIndexAtOrBefore } from '../../../lib/math/interpolate';

type Props = { aircraft: SupernovaDataset };

/**
 * Download/upload throughput over this entity's own playback window and
 * cursor — same windowing/cursor idiom as ParamChart.tsx, just two series
 * on one chart instead of one, since throughput is naturally read as a pair.
 */
export function ThroughputChart({ aircraft }: Props) {
  const windowStartSec = useSupernovaStore((s) => s.windowStartSec[aircraft.id] ?? 0);
  const windowEndSec = useSupernovaStore((s) => s.windowEndSec[aircraft.id] ?? aircraft.meta.durationSec);

  const isAbsolute = isAbsoluteEpochSeconds(aircraft.raw.timeSec[0]);
  const timeScale = isAbsolute ? 1000 : 1;

  const opt = useMemo<EChartsOption>(() => {
    const r = aircraft.raw;
    const t0 = r.timeSec[0];
    let startIdx = findIndexAtOrBefore(r.timeSec, t0 + windowStartSec);
    if (startIdx < 0) startIdx = 0;
    let endIdx = findIndexAtOrBefore(r.timeSec, t0 + windowEndSec);
    if (endIdx < startIdx) endIdx = startIdx;

    const timeWindow = r.timeSec.subarray(startIdx, endIdx + 1);
    const dlWindow = r.downloadMbps.subarray(startIdx, endIdx + 1);
    const ulWindow = r.uploadMbps.subarray(startIdx, endIdx + 1);
    const dl = downsamplePairs(timeWindow, dlWindow).map(([x, y]) => [x * timeScale, y] as [number, number]);
    const ul = downsamplePairs(timeWindow, ulWindow).map(([x, y]) => [x * timeScale, y] as [number, number]);

    return {
      title: { text: 'Download / upload throughput', left: 0, textStyle: { color: '#cbd5e1', fontSize: 12 } },
      legend: { data: ['Download', 'Upload'], textStyle: { color: '#cbd5e1' }, right: 0 },
      grid: { left: 44, right: 10, top: 28, bottom: 22 },
      xAxis: {
        type: isAbsolute ? 'time' : 'value',
        axisLabel: {
          color: '#94a3b8', fontSize: 9,
          formatter: (v: number) => (isAbsolute ? formatClockTime(v / timeScale) : formatSeconds(v)),
        },
        splitLine: { lineStyle: { color: '#1f2937' } },
      },
      yAxis: {
        type: 'value',
        name: 'Mbps',
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#243243' } },
      },
      series: [
        { name: 'Download', type: 'line', showSymbol: false, sampling: 'lttb', data: dl, lineStyle: { color: '#3498db', width: 1.5 } },
        { name: 'Upload', type: 'line', showSymbol: false, sampling: 'lttb', data: ul, lineStyle: { color: '#9b59b6', width: 1.5 } },
      ],
      tooltip: { trigger: 'axis' },
    } as EChartsOption;
  }, [aircraft, windowStartSec, windowEndSec, isAbsolute, timeScale]);

  return (
    <TimeCursorChart
      option={opt}
      height={140}
      timeOrigin={aircraft.raw.timeSec[0]}
      timeScale={timeScale}
      getPlaybackSec={() => useSupernovaStore.getState().playbackSec[aircraft.id] ?? 0}
      onSeek={(t) => useSupernovaStore.getState().setAircraftPlayback(aircraft.id, t)}
    />
  );
}
