import { useEffect, useRef, useState } from 'react';
import { StaticChart, downsamplePairs } from '../../../../../components/charts/base';
import {
  avgMarkLine, chartGrid, lineSeries, meanOf, multiSeriesTooltip,
  seriesColor, timeAxis, TIME_SCALE, valueAxis, AXIS_LABEL_COLOR,
} from '../../../../lib/chartTheme';
import type { FlightDebriefColumnEntry } from '../../../../lib/apiTypes';
import type { GraphCardConfig } from '../dashboardTypes';
import { MissingColumn } from './MissingColumn';
import { displayName, type ColumnDisplayNames } from '../../../../lib/columnDisplayNames';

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
  config: GraphCardConfig, timeSec: number[], columnsByName: Record<string, FlightDebriefColumnEntry>,
  displayNames: ColumnDisplayNames,
) {
  const isSingle = config.columns.length === 1;
  const times = Float64Array.from(timeSec, (t) => t * TIME_SCALE);

  const series = config.columns.map((col, i) => {
    const values = columnsByName[col].values as number[];
    const color = seriesColor(i);
    return {
      ...lineSeries({ name: displayName(displayNames, col), color, data: downsamplePairs(times, values) }),
      // A lone series reads well as a wash under its own line; several series
      // skip the fill so overlapping washes don't muddy the comparison. The
      // average marker is likewise only legible when there's one line.
      ...(isSingle
        ? { areaStyle: { color, opacity: 0.1 }, markLine: avgMarkLine(meanOf(values)) }
        : {}),
    };
  });

  return {
    grid: chartGrid(isSingle ? 0 : 1),
    xAxis: timeAxis(),
    yAxis: valueAxis(),
    tooltip: multiSeriesTooltip({}),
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
  config, timeSec, columnsByName, displayNames,
}: {
  config: GraphCardConfig;
  timeSec: number[];
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  displayNames: ColumnDisplayNames;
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
    content = <MissingColumn columns={missing} displayNames={displayNames} />;
  } else if (height > 0) {
    content = <StaticChart height={height} option={buildOption(config, timeSec, columnsByName, displayNames)} notMerge />;
  }

  return (
    <div ref={ref} style={{ height: '100%', minHeight: MIN_HEIGHT }}>
      {content}
    </div>
  );
}
