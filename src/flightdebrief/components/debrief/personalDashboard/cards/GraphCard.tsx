import { useEffect, useRef, useState } from 'react';
import { StaticChart, downsamplePairs } from '../../../../../components/charts/base';
import { TIME_AXIS } from '../../../../lib/chartAxis';
import type { FlightDebriefColumnEntry } from '../../../../lib/apiTypes';
import type { GraphCardConfig } from '../dashboardTypes';
import { MissingColumn } from './MissingColumn';

// Validated dark-mode categorical order (see dataviz skill palette.md) - fixed
// slot order is the CVD-safety mechanism, never cycled/reassigned by rank.
const SERIES_COLORS = ['#3987e5', '#008300', '#d55181', '#c98500', '#199e70', '#d95926', '#9085e9', '#e66767'];

const GRIDLINE = '#243040';
const AXIS_LINE = '#334155';
const AXIS_LABEL = '#7c8ba1';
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

function buildOption(config: GraphCardConfig, timeSec: number[], columnsByName: Record<string, FlightDebriefColumnEntry>) {
  const isSingle = config.columns.length === 1;
  const times = Float64Array.from(timeSec, (t) => t * 1000);
  const series = config.columns.map((col, i) => {
    const color = SERIES_COLORS[i % SERIES_COLORS.length];
    return {
      name: col,
      type: 'line' as const,
      showSymbol: false,
      smooth: true,
      lineStyle: { color, width: 2 },
      // A single series reads as a wash under its own line; multiple series
      // skip the fill so overlapping washes don't muddy the comparison.
      ...(isSingle ? { areaStyle: { color, opacity: 0.1 } } : {}),
      emphasis: { focus: 'series' as const },
      data: downsamplePairs(times, columnsByName[col].values as number[]),
    };
  });

  return {
    grid: { top: 12, left: 8, right: 12, bottom: isSingle ? 28 : 52, containLabel: true },
    xAxis: {
      ...TIME_AXIS,
      axisLine: { lineStyle: { color: AXIS_LINE } },
      axisLabel: { ...TIME_AXIS.axisLabel, color: AXIS_LABEL },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value' as const,
      axisLine: { show: false },
      axisLabel: { color: AXIS_LABEL },
      splitLine: { lineStyle: { color: GRIDLINE } },
    },
    tooltip: {
      trigger: 'axis' as const,
      axisPointer: { type: 'cross' as const, label: { backgroundColor: '#334155' } },
    },
    ...(isSingle ? {} : { legend: { data: config.columns, bottom: 4, textStyle: { color: AXIS_LABEL, fontSize: 10 } } }),
    series,
  };
}

export function GraphCard({
  config, timeSec, columnsByName,
}: {
  config: GraphCardConfig;
  timeSec: number[];
  columnsByName: Record<string, FlightDebriefColumnEntry>;
}) {
  // One wrapper stays mounted across every state (empty/missing/chart) so
  // ResizeObserver attaches once and keeps tracking - if the ref'd element
  // only existed inside a conditional branch, swapping branches would swap
  // the underlying DOM node without re-running the (mount-only) effect that
  // attaches the observer, leaving height stuck at 0 forever.
  const [ref, height] = useMeasuredHeight();

  const missing = config.columns.filter((c) => !columnsByName[c]);

  let content: React.ReactNode;
  if (config.columns.length === 0) {
    content = <div className="dashboard-card-empty">בחר עמודות להצגה</div>;
  } else if (missing.length > 0) {
    content = <MissingColumn columns={missing} />;
  } else if (height > 0) {
    content = <StaticChart height={height} option={buildOption(config, timeSec, columnsByName)} notMerge />;
  }

  return (
    <div ref={ref} style={{ height: '100%', minHeight: MIN_HEIGHT }}>
      {content}
    </div>
  );
}
