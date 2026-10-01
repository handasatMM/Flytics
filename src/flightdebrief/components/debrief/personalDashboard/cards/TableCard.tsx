import type { FlightDebriefColumnEntry } from '../../../../lib/apiTypes';
import type { TableCardConfig } from '../dashboardTypes';
import { nearestTimeIndex, rangeSecToIndexRange } from '../dashboardAggregations';
import { MissingColumn } from './MissingColumn';
import { displayName, type ColumnDisplayNames } from '../../../../lib/columnDisplayNames';
import { translateValue, type Codebook } from '../../../../lib/columnCodebook';
import { formatClockTime } from '../../../../../lib/geo/time';

export function TableCard({
  config, timeSec, columnsByName, displayNames, codebook = {},
  selectedTimeSec = null, rangeSec = null,
}: {
  config: TableCardConfig;
  timeSec: number[];
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  displayNames: ColumnDisplayNames;
  /** Admin-defined raw-value -> label translations, by raw column name — a
   * column with no codebook entries just shows its raw value. */
  codebook?: Codebook;
  /** When set, shows only the one row nearest that instant instead of the
   * usual full table — the personal dashboard's click-to-filter. Takes
   * priority over `rangeSec` below when both happen to be set. */
  selectedTimeSec?: number | null;
  /** When set (the toolbar's time-range slider), shows only rows inside that
   * [startSec, endSec] window instead of every row. */
  rangeSec?: readonly [number, number] | null;
}) {
  if (config.columns.length === 0) {
    return <div className="dashboard-card-empty">בחר עמודות להצגה</div>;
  }
  const missing = config.columns.filter((c) => !columnsByName[c]);
  if (missing.length > 0) return <MissingColumn columns={missing} displayNames={displayNames} />;

  let rowIndices: number[];
  if (selectedTimeSec !== null && timeSec.length > 0) {
    rowIndices = [nearestTimeIndex(timeSec, selectedTimeSec)];
  } else {
    const indexRange = rangeSecToIndexRange(timeSec, rangeSec ?? null);
    const [lo, hi] = indexRange ?? [0, timeSec.length - 1];
    rowIndices = Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i);
  }

  return (
    <table className="debrief-results-table dashboard-table">
      <thead>
        <tr>
          <th>זמן</th>
          {config.columns.map((col) => <th key={col}>{displayName(displayNames, col)}</th>)}
        </tr>
      </thead>
      <tbody>
        {rowIndices.map((i) => (
          <tr key={i}>
            <td>{timeSec[i] !== undefined ? formatClockTime(timeSec[i]) : ''}</td>
            {config.columns.map((col) => {
              const raw = columnsByName[col].values[i] ?? null;
              return <td key={col}>{translateValue(codebook, col, raw)}</td>;
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
