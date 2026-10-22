import type { FlightDebriefColumnEntry, NumericSeries } from '../../../../lib/apiTypes';
import type { KpiCardConfig } from '../dashboardTypes';
import {
  average, minValue, maxValue, lastDefined, firstDefined, sumNumeric, countMatching,
  nearestTimeIndex, valueAtIndex, rangeSecToIndexRange,
} from '../dashboardAggregations';
import { MissingColumn } from './MissingColumn';
import { displayName, type ColumnDisplayNames } from '../../../../lib/columnDisplayNames';
import { translateValue, type Codebook } from '../../../../lib/columnCodebook';
import { formatXValue, type XAxisMode } from '../../../../lib/xAxisMode';

const AGGREGATION_LABELS: Record<KpiCardConfig['aggregation'], string> = {
  average: 'ממוצע',
  min: 'מינימום',
  max: 'מקסימום',
  last: 'ערך אחרון',
  first: 'ערך ראשון',
  sum: 'סכום',
  count: 'ספירת',
};

export function KpiCard({
  config, timeSec, xMode = 'time', columnsByName, displayNames, codebook = {},
  selectedTimeSec = null, rangeSec = null,
}: {
  config: KpiCardConfig;
  timeSec: NumericSeries;
  xMode?: XAxisMode;
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  displayNames: ColumnDisplayNames;
  /** Admin-defined raw-value -> label translations, by raw column name —
   * applied only to the raw-value results below (the instant, first, last),
   * never to a computed statistic (average/min/max/sum/count) which isn't
   * itself one of the data's own coded values. */
  codebook?: Codebook;
  /** When set (a moment picked on any graph or the map), the card shows the
   * raw value at that instant instead of its configured whole-flight
   * aggregation — the personal dashboard's click-to-filter. Takes priority
   * over `rangeSec` below when both happen to be set. */
  selectedTimeSec?: number | null;
  /** When set (the toolbar's time-range slider), the aggregation below runs
   * over just that [startSec, endSec] window instead of the whole flight. */
  rangeSec?: readonly [number, number] | null;
}) {
  if (!config.column) return <div className="dashboard-card-empty">בחר עמודה</div>;
  const col = columnsByName[config.column];
  if (!col) return <MissingColumn columns={[config.column]} displayNames={displayNames} />;
  if (config.aggregation === 'count' && !config.matchValue.trim() && selectedTimeSec === null) {
    return <div className="dashboard-card-empty">הזן ערך לספירה</div>;
  }

  const colLabel = displayName(displayNames, config.column);
  // A number with no codebook entry stays a number, so it is rounded like
  // every other KPI instead of printing a float32's full expansion.
  const translate = (raw: number | string | null) => {
    if (raw === null) return raw;
    const label = translateValue(codebook, config.column, raw);
    return typeof raw === 'number' && label === String(raw) ? raw : label;
  };
  let result: number | string | null;
  let subLabel: string;

  if (selectedTimeSec !== null && timeSec.length > 0) {
    const idx = nearestTimeIndex(timeSec, selectedTimeSec);
    result = translate(valueAtIndex(col, idx));
    subLabel = `בזמן ${formatXValue(xMode, timeSec[idx])} · ${colLabel}`;
  } else {
    const indexRange = rangeSecToIndexRange(timeSec, rangeSec ?? null);
    switch (config.aggregation) {
      case 'average': result = average(col, indexRange); break;
      case 'min': result = minValue(col, indexRange); break;
      case 'max': result = maxValue(col, indexRange); break;
      case 'last': result = translate(lastDefined(col, indexRange)); break;
      case 'first': result = translate(firstDefined(col, indexRange)); break;
      case 'sum': result = sumNumeric(col, indexRange); break;
      case 'count': result = countMatching(col, config.matchValue, indexRange); break;
    }
    const aggLabel = config.aggregation === 'count'
      ? `${AGGREGATION_LABELS.count} "${config.matchValue}"`
      : AGGREGATION_LABELS[config.aggregation];
    subLabel = rangeSec
      ? `${aggLabel} · ${colLabel} · ${formatXValue(xMode, rangeSec[0])}–${formatXValue(xMode, rangeSec[1])}`
      : `${aggLabel} · ${colLabel}`;
  }
  const display = result === null ? '—' : typeof result === 'number' ? result.toFixed(2) : result;

  return (
    <div className="dashboard-kpi-value">
      <div className="dashboard-kpi-number">{display}</div>
      <div className="dashboard-kpi-sub">{subLabel}</div>
    </div>
  );
}
