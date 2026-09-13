import type { FlightDebriefColumnEntry } from '../../../../lib/apiTypes';
import type { TableCardConfig } from '../dashboardTypes';
import { MissingColumn } from './MissingColumn';
import { displayName, type ColumnDisplayNames } from '../../../../lib/columnDisplayNames';

const MAX_ROWS = 500;

export function TableCard({
  config, timeSec, columnsByName, displayNames,
}: {
  config: TableCardConfig;
  timeSec: number[];
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  displayNames: ColumnDisplayNames;
}) {
  if (config.columns.length === 0) {
    return <div className="dashboard-card-empty">בחר עמודות להצגה</div>;
  }
  const missing = config.columns.filter((c) => !columnsByName[c]);
  if (missing.length > 0) return <MissingColumn columns={missing} displayNames={displayNames} />;

  const rowCount = Math.min(timeSec.length, MAX_ROWS);

  return (
    <table className="debrief-results-table dashboard-table">
      <thead>
        <tr>
          <th>זמן (שנ&apos;)</th>
          {config.columns.map((col) => <th key={col}>{displayName(displayNames, col)}</th>)}
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: rowCount }, (_, i) => (
          <tr key={i}>
            <td>{timeSec[i]?.toFixed(1)}</td>
            {config.columns.map((col) => <td key={col}>{String(columnsByName[col].values[i] ?? '—')}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
