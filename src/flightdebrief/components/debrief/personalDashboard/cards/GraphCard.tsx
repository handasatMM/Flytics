import { useEffect, useMemo, useRef, useState } from 'react';
import { downsamplePairs } from '../../../../../components/charts/base';
import { DashboardChart } from './DashboardChart';
import {
  avgMarkLine, chartGrid, lineSeries, meanOf, multiSeriesTooltip, relativeAxis,
  selectionMarkLine, seriesColor, timeAxis, TIME_SCALE, toRelativePairs, valueAxis,
  AXIS_LABEL_COLOR, AXIS_FONT_SIZE,
} from '../../../../lib/chartTheme';
import type { FlightDebriefColumnEntry, NumericSeries } from '../../../../lib/apiTypes';
import type { GraphCardConfig } from '../dashboardTypes';
import { MissingColumn } from './MissingColumn';
import { displayName, type ColumnDisplayNames } from '../../../../lib/columnDisplayNames';
import { translateValue, type Codebook } from '../../../../lib/columnCodebook';
import { formatXValue, type XAxisMode } from '../../../../lib/xAxisMode';

const MIN_HEIGHT = 140;

function useMeasuredHeight() {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect.height;
      if (h) setHeight(h);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, height] as const;
}

/** Styled through the shared chartTheme so a dashboard card, the Flight Info
 * pop-out, and a telemetry strip all read as the same chart. */
function buildOption(
  config: GraphCardConfig, timeSec: NumericSeries, columnsByName: Record<string, FlightDebriefColumnEntry>,
  displayNames: ColumnDisplayNames, codebook: Codebook,
  selectedTimeSec: number | null,
  relative: boolean, xMode: XAxisMode,
) {
  const isSingle = config.columns.length === 1;
  const times = Float64Array.from(timeSec, (t) => t * TIME_SCALE);
  const selectionMs = selectedTimeSec !== null ? selectedTimeSec * TIME_SCALE : null;

  const series = config.columns.map((col, i) => {
    const values = columnsByName[col].values as number[];
    const color = seriesColor(i);
    // Both markers live on the same series' markLine — ECharts only allows
    // one per series, but its `data` array can mix a horizontal (yAxis) entry
    // with a vertical (xAxis) one freely. Attached to the first series only;
    // a markLine draws across the whole plot regardless of which series owns it.
    // The average line is suppressed in relative mode: it is drawn at a real
    // value, and the axis is no longer in real values, so it would sit at an
    // arbitrary height. The selection marker is vertical and unaffected.
    const markLineData = [
      ...(isSingle && !relative ? avgMarkLine(meanOf(values))?.data ?? [] : []),
      ...(i === 0 ? selectionMarkLine(selectionMs)?.data ?? [] : []),
    ];
    const pairs = downsamplePairs(times, values);
    return {
      ...lineSeries({
        name: displayName(displayNames, col),
        color,
        data: (relative ? toRelativePairs(pairs) : pairs) as [number, number][],
      }),
      // A lone series reads well as a wash under its own line; several series
      // skip the fill so overlapping washes don't muddy the comparison.
      ...(isSingle ? { areaStyle: { color, opacity: 0.1 } } : {}),
      ...(markLineData.length > 0
        ? { markLine: { silent: true, symbol: ['none', 'none'] as [string, string], animation: false, data: markLineData } }
        : {}),
    };
  });

  // A single-column graph whose column carries a dictionary (see the "מילון"
  // admin tab) plots the same raw numbers as always, but labels the y-axis
  // ticks with their meaning instead of the bare code — e.g. a flight-mode
  // column reads "אוטומטי"/"ידני" up the axis instead of "15"/"0". Only
  // meaningful with one series: two differently-coded columns sharing an
  // axis would have their ticks collide.
  const singleColumn = isSingle ? config.columns[0] : undefined;
  // A dictionary labels the axis with what each raw value MEANS, which only
  // makes sense while the axis still shows raw values.
  const singleCodebook = relative ? undefined : (singleColumn ? codebook[singleColumn] : undefined);
  const yAxis = singleCodebook
    ? valueAxis({
      axisLabel: {
        color: AXIS_LABEL_COLOR, fontSize: AXIS_FONT_SIZE,
        formatter: (v: number) => translateValue(codebook, singleColumn!, v),
      },
    })
    : (relative ? relativeAxis() : valueAxis());

  return {
    backgroundColor: 'transparent',
    textStyle: { color: '#cbd5e1' },
    animation: false,
    grid: chartGrid(isSingle ? 0 : 1),
    // No min/max here: the visible window is the dashboard's shared one and
    // is applied by DashboardChart on top of this option. The label under the
    // cursor on the axis itself shows the time being pointed at.
    xAxis: {
      ...timeAxis(xMode),
      axisPointer: {
        label: {
          show: true,
          formatter: (p: { value: unknown }) => formatXValue(xMode, Number(p.value) / TIME_SCALE),
          backgroundColor: '#1e293b',
          color: '#e2e8f0',
          fontSize: 11,
        },
      },
    },
    yAxis,
    tooltip: multiSeriesTooltip({}, xMode),
    ...(isSingle
      ? {}
      : {
        legend: {
          data: config.columns.map((c) => displayName(displayNames, c)),
          bottom: 2,
          textStyle: { color: AXIS_LABEL_COLOR, fontSize: 10 },
        },
      }),
    series,
  };
}

export function GraphCard({
  config, timeSec, columnsByName, displayNames, codebook = {},
  selectedTimeSec = null, rangeSec = null, onSelectTime, xMode = 'time', onRangeChange,
}: {
  config: GraphCardConfig;
  timeSec: NumericSeries;
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  displayNames: ColumnDisplayNames;
  /** Admin-defined raw-value -> label translations, by raw column name —
   * used to label the y-axis of a single-column graph whose column has a
   * dictionary. */
  codebook?: Codebook;
  /** The dashboard-wide selected instant (from clicking any graph or the
   * map), drawn here as a vertical marker — null when nothing is selected. */
  selectedTimeSec?: number | null;
  /** The toolbar's time-range slider: crops the x-axis to [startSec, endSec]
   * instead of showing the whole flight — null shows everything. */
  rangeSec?: readonly [number, number] | null;
  /** Clicking the plot reports the clicked moment (elapsed/absolute seconds,
   * matching `timeSec`'s own unit) so every other card can filter to it. */
  onSelectTime?: (timeSec: number) => void;
  /** Whether samples are keyed by clock or by row position. */
  xMode?: XAxisMode;
  /** Moves the dashboard's shared time window (drag / Shift+wheel / + -). */
  onRangeChange?: (range: readonly [number, number] | null) => void;
}) {
  // One wrapper stays mounted across every state (empty/missing/chart) so
  // ResizeObserver attaches once and keeps tracking - if the ref'd element
  // only existed inside a conditional branch, swapping branches would swap
  // the underlying DOM node without re-running the (mount-only) effect that
  // attaches the observer, leaving height stuck at 0 forever.
  const [ref, height] = useMeasuredHeight();

  const missing = config.columns.filter((c) => !columnsByName[c]);
  const ready = config.columns.length > 0 && missing.length === 0;
  const relative = config.relative ?? false;
  const option = useMemo(
    () => (ready
      ? buildOption(config, timeSec, columnsByName, displayNames, codebook, selectedTimeSec, relative, xMode)
      : null),
    [ready, config, timeSec, columnsByName, displayNames, codebook, selectedTimeSec, relative, xMode],
  );
  const bounds = useMemo(
    () => [timeSec[0] ?? 0, timeSec[timeSec.length - 1] ?? 0] as const,
    [timeSec],
  );

  let content: React.ReactNode;
  if (config.columns.length === 0) {
    content = <div className="dashboard-card-empty">בחר עמודות להצגה</div>;
  } else if (missing.length > 0) {
    content = <MissingColumn columns={missing} displayNames={displayNames} />;
  } else if (height > 0 && option) {
    content = (
      <DashboardChart
        height={height}
        option={option}
        scale={TIME_SCALE}
        bounds={bounds}
        xWindow={rangeSec}
        onXWindowChange={(r) => onRangeChange?.(r)}
        onPointClick={onSelectTime}
      />
    );
  }

  return (
    <div ref={ref} style={{ height: '100%', minHeight: MIN_HEIGHT }}>
      {content}
    </div>
  );
}
