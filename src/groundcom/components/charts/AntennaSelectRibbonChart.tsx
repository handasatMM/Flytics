import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { GroundComDataset } from '../../lib/types';
import { TimeCursorChart } from '../../../components/charts/base';
import { formatClockTime, formatSeconds, formatTimestamp, isAbsoluteEpochSeconds } from '../../../lib/geo/time';
import { useGroundComStore } from '../../features/aircraft/store';
import { findIndexAtOrBefore } from '../../../lib/math/interpolate';
import { parseAntennaSelection, antennaSelectionLabel, ANTENNA_ACTIVE_COLOR } from '../../lib/antenna';
import type { AntennaSelection } from '../../lib/antenna';

type Props = { aircraft: GroundComDataset };

/**
 * Which antenna was live, over time — `antSelectInd` as a run-length ribbon.
 *
 * A ribbon rather than a line, for the same reason the ground-station ribbon
 * beside it is one: the value is a two-state selection, not a quantity, so
 * there is nothing meaningful between "top" and "bottom" for a line to draw
 * through. What an operator wants from it is when it switched and how long it
 * stayed, which is exactly what a run reads as.
 *
 * The colours are NOT the ten-colour categorical palette the station ribbon
 * cycles through. Green here means the same thing it means on the 3D model —
 * this is the antenna that was transmitting — so the two surfaces agree and
 * the ribbon doubles as the legend for the model.
 */

/** Top is the brighter of the two: it matches the live-antenna green in the 3D
 * view, and the bottom one is the same hue stepped down so the pair reads as
 * one family rather than as two unrelated categories. */
const UP_COLOR = ANTENNA_ACTIVE_COLOR;
const DOWN_COLOR = '#17795f';
/** Anything the column said that was neither — drawn, not hidden, because a
 * stretch of unreadable values is itself worth seeing. */
const UNKNOWN_COLOR = '#49586b';

function colorFor(sel: AntennaSelection | null): string {
  if (sel === 'up') return UP_COLOR;
  if (sel === 'down') return DOWN_COLOR;
  return UNKNOWN_COLOR;
}

export function AntennaSelectRibbonChart({ aircraft }: Props) {
  const isAbsolute = isAbsoluteEpochSeconds(aircraft.raw.timeSec[0]);
  const timeScale = isAbsolute ? 1000 : 1;

  const windowStartSec = useGroundComStore((s) => s.windowStartSec[aircraft.id] ?? 0);
  const windowEndSec = useGroundComStore((s) => s.windowEndSec[aircraft.id] ?? aircraft.meta.durationSec);

  const opt = useMemo<EChartsOption>(() => {
    const r = aircraft.raw;
    const n = r.timeSec.length;
    if (n === 0) return {};

    const t0 = r.timeSec[0];
    let startIdx = findIndexAtOrBefore(r.timeSec, t0 + windowStartSec);
    if (startIdx < 0) startIdx = 0;
    let endIdx = findIndexAtOrBefore(r.timeSec, t0 + windowEndSec);
    if (endIdx < startIdx) endIdx = startIdx;

    // Run-length encode on the NORMALISED value, so a source that spells it
    // "Up" on one row and "UP" on the next produces one run, not two.
    const segments: { start: number; end: number; sel: AntennaSelection | null; raw: string }[] = [];
    let runStart = r.timeSec[startIdx];
    let runSel = parseAntennaSelection(r.antSelectInd[startIdx]);
    let runRaw = r.antSelectInd[startIdx] ?? '';
    for (let i = startIdx + 1; i <= endIdx; i++) {
      const sel = parseAntennaSelection(r.antSelectInd[i]);
      if (sel !== runSel) {
        segments.push({ start: runStart, end: r.timeSec[i], sel: runSel, raw: runRaw });
        runStart = r.timeSec[i];
        runSel = sel;
        runRaw = r.antSelectInd[i] ?? '';
      }
    }
    segments.push({ start: runStart, end: r.timeSec[endIdx], sel: runSel, raw: runRaw });

    return {
      title: { text: 'Selected antenna', left: 0, textStyle: { color: '#cbd5e1', fontSize: 12 } },
      // Wider gutter than the station ribbon beside it: "antenna" is a longer
      // word than "station" and was being clipped to "ntenna" at 48.
      grid: { left: 64, right: 16, top: 28, bottom: 48 },
      xAxis: {
        type: isAbsolute ? 'time' : 'value',
        axisLabel: {
          color: '#94a3b8',
          formatter: (v: number) => isAbsolute ? formatClockTime(v / timeScale) : formatSeconds(v),
        },
      },
      yAxis: {
        type: 'category', data: ['antenna'],
        axisLabel: { color: '#94a3b8' }, axisLine: { show: false }, axisTick: { show: false },
      },
      tooltip: {
        trigger: 'item',
        // The raw value rides along next to the interpreted one: if a source
        // starts writing something unexpected, that is visible here rather
        // than silently collapsing into "Unknown".
        formatter: (p: any) => {
          const label = antennaSelectionLabel(p.data.sel);
          const raw = p.data.raw ? ` (${p.data.raw})` : '';
          return `${label}${raw} · ${formatTimestamp(p.data.start)} – ${formatTimestamp(p.data.end)}`;
        },
      },
      series: [
        {
          type: 'custom',
          renderItem: (_params: any, api: any) => {
            const start = api.coord([api.value(0), 0]);
            const end = api.coord([api.value(1), 0]);
            const height = api.size([0, 1])[1] * 0.6;
            return {
              type: 'rect',
              shape: { x: start[0], y: start[1] - height / 2, width: Math.max(1, end[0] - start[0]), height },
              style: { fill: api.value(3) as unknown as string },
            };
          },
          encode: { x: [0, 1], y: 2, tooltip: [0, 1, 2] },
          data: segments.map((s) => ({
            value: [s.start * timeScale, s.end * timeScale, 'antenna', colorFor(s.sel)],
            sel: s.sel, raw: s.raw, start: s.start, end: s.end,
            itemStyle: { color: colorFor(s.sel) },
          })),
        },
      ],
    };
  }, [aircraft, isAbsolute, timeScale, windowStartSec, windowEndSec]);

  return (
    <TimeCursorChart
      option={opt}
      height={90}
      timeOrigin={aircraft.raw.timeSec[0]}
      timeScale={timeScale}
      getPlaybackSec={() => useGroundComStore.getState().playbackSec[aircraft.id] ?? 0}
      onSeek={(t) => useGroundComStore.getState().setAircraftPlayback(aircraft.id, t)}
    />
  );
}
