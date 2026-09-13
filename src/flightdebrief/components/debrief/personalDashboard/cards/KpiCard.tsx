import type { FlightDebriefColumnEntry } from '../../../../lib/apiTypes';
import type { KpiCardConfig } from '../dashboardTypes';
import { average, minValue, maxValue, lastDefined, firstDefined, sumNumeric, countMatching } from '../dashboardAggregations';
import { MissingColumn } from './MissingColumn';
import { displayName, type ColumnDisplayNames } from '../../../../lib/columnDisplayNames';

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
  config, columnsByName, displayNames,
}: {
  config: KpiCardConfig;
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  displayNames: ColumnDisplayNames;
}) {
  if (!config.column) return <div className="dashboard-card-empty">בחר עמודה</div>;
  const col = columnsByName[config.column];
  if (!col) return <MissingColumn columns={[config.column]} displayNames={displayNames} />;
  if (config.aggregation === 'count' && !config.matchValue.trim()) {
    return <div className="dashboard-card-empty">הזן ערך לספירה</div>;
  }

  let result: number | string | null;
  switch (config.aggregation) {
    case 'average': result = average(col); break;
    case 'min': result = minValue(col); break;
    case 'max': result = maxValue(col); break;
    case 'last': result = lastDefined(col); break;
    case 'first': result = firstDefined(col); break;
    case 'sum': result = sumNumeric(col); break;
    case 'count': result = countMatching(col, config.matchValue); break;
  }
  const display = result === null ? '—' : typeof result === 'number' ? result.toFixed(2) : result;
  const colLabel = displayName(displayNames, config.column);
  const subLabel = config.aggregation === 'count'
    ? `${AGGREGATION_LABELS.count} "${config.matchValue}" · ${colLabel}`
    : `${AGGREGATION_LABELS[config.aggregation]} · ${colLabel}`;

  return (
    <div className="dashboard-kpi-value">
      <div className="dashboard-kpi-number">{display}</div>
      <div className="dashboard-kpi-sub">{subLabel}</div>
    </div>
  );
}
