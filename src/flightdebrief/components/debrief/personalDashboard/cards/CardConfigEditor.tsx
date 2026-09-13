import type { FlightDebriefColumnEntry } from '../../../../lib/apiTypes';
import type { DashboardCard, KpiAggregation } from '../dashboardTypes';
import { ColumnPickerSingle, ColumnPickerMulti } from './ColumnPicker';
import type { ColumnDisplayNames } from '../../../../lib/columnDisplayNames';

const KPI_AGGREGATIONS: { id: KpiAggregation; label: string }[] = [
  { id: 'average', label: 'ממוצע' },
  { id: 'min', label: 'מינימום' },
  { id: 'max', label: 'מקסימום' },
  { id: 'last', label: 'ערך אחרון' },
  { id: 'first', label: 'ערך ראשון' },
  { id: 'sum', label: 'סכום' },
  { id: 'count', label: 'ספירת ערך' },
];

export function CardConfigEditor({
  card, columnsByName, displayNames, onChange,
}: {
  card: DashboardCard;
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  displayNames: ColumnDisplayNames;
  onChange: (card: DashboardCard) => void;
}) {
  return (
    <div className="dashboard-card-config">
      <input
        type="text"
        className="dashboard-card-title-input"
        value={card.title}
        onChange={(e) => onChange({ ...card, title: e.target.value })}
        placeholder="כותרת"
      />
      {(card.type === 'graph' || card.type === 'table') && (
        <ColumnPickerMulti
          columnsByName={columnsByName}
          displayNames={displayNames}
          values={card.columns}
          onChange={(columns) => onChange({ ...card, columns })}
          kindFilter={card.type === 'graph' ? 'numeric' : 'any'}
        />
      )}
      {card.type === 'kpi' && (
        <>
          <ColumnPickerSingle
            columnsByName={columnsByName}
            displayNames={displayNames}
            value={card.column}
            onChange={(column) => onChange({ ...card, column })}
            kindFilter={card.aggregation === 'sum' ? 'numeric' : 'any'}
          />
          <select
            className="dashboard-kpi-aggregation-select"
            value={card.aggregation}
            onChange={(e) => onChange({ ...card, aggregation: e.target.value as KpiAggregation })}
          >
            {KPI_AGGREGATIONS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
          {card.aggregation === 'count' && (
            <input
              type="text"
              className="dashboard-card-title-input"
              value={card.matchValue}
              onChange={(e) => onChange({ ...card, matchValue: e.target.value })}
              placeholder="ערך לספירה (למשל: 1)"
            />
          )}
        </>
      )}
    </div>
  );
}
