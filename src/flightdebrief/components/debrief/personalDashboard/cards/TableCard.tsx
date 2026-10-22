import { useEffect, useMemo, useState } from 'react';
import type { FlightDebriefColumnEntry, NumericSeries } from '../../../../lib/apiTypes';
import type { TableCardConfig } from '../dashboardTypes';
import { nearestTimeIndex, rangeSecToIndexRange } from '../dashboardAggregations';
import { MissingColumn } from './MissingColumn';
import { displayName, type ColumnDisplayNames } from '../../../../lib/columnDisplayNames';
import { translateValue, type Codebook } from '../../../../lib/columnCodebook';
import { formatXValue, type XAxisMode } from '../../../../lib/xAxisMode';

/** Rows drawn before the card asks whether you want more.
 *
 * A flight is routinely tens of thousands of samples, and this table used to
 * render one <tr> per sample the moment the card appeared — which froze the
 * dashboard for seconds on a long flight, for rows nobody had scrolled to yet.
 * Paging keeps the first paint cheap no matter how long the flight is. */
const PAGE_SIZE = 200;

/**
 * A cell's text: the codebook label when the value has one, otherwise the
 * value itself. Numeric columns are stored as float32, whose exact expansion
 * (146.89999389648438 for 146.9) is noise rather than precision — float32
 * carries about seven significant digits, so that is what is printed.
 */
function cellText(codebook: Codebook, column: string, raw: number | string | null): string {
  const label = translateValue(codebook, column, raw);
  if (typeof raw !== 'number' || label !== String(raw)) return label;
  return String(Number(raw.toPrecision(7)));
}

export function TableCard({
  config, timeSec, xMode = 'time', columnsByName, displayNames, codebook = {},
  selectedTimeSec = null, rangeSec = null,
}: {
  config: TableCardConfig;
  timeSec: NumericSeries;
  xMode?: XAxisMode;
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
  const [visible, setVisible] = useState(PAGE_SIZE);

  const missing = config.columns.filter((c) => !columnsByName[c]);
  const missingCount = missing.length;
  const columnKey = config.columns.join('|');
  const rangeStart = rangeSec?.[0] ?? null;
  const rangeEnd = rangeSec?.[1] ?? null;

  const rowIndices = useMemo(() => {
    if (config.columns.length === 0 || missingCount > 0) return [];
    if (selectedTimeSec !== null && timeSec.length > 0) {
      return [nearestTimeIndex(timeSec, selectedTimeSec)];
    }
    const indexRange = rangeSecToIndexRange(timeSec, rangeSec ?? null);
    const [lo, hi] = indexRange ?? [0, timeSec.length - 1];
    return Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columnKey, missingCount, timeSec, selectedTimeSec, rangeStart, rangeEnd]);

  // Narrowing the range or picking a moment produces a different table, so the
  // page count starts over rather than carrying a previous "load more" depth
  // into a set the operator has not scrolled yet.
  useEffect(() => { setVisible(PAGE_SIZE); }, [rowIndices]);

  if (config.columns.length === 0) {
    return <div className="dashboard-card-empty">בחר עמודות להצגה</div>;
  }
  if (missingCount > 0) return <MissingColumn columns={missing} displayNames={displayNames} />;

  const shown = rowIndices.slice(0, visible);
  const remaining = rowIndices.length - shown.length;

  return (
    <>
      <table className="debrief-results-table dashboard-table">
        <thead>
          <tr>
            <th>זמן</th>
            {config.columns.map((col) => <th key={col}>{displayName(displayNames, col)}</th>)}
          </tr>
        </thead>
        <tbody>
          {shown.map((i) => (
            <tr key={i}>
              <td>{timeSec[i] !== undefined ? formatXValue(xMode, timeSec[i]) : ''}</td>
              {config.columns.map((col) => {
                const raw = columnsByName[col].values[i] ?? null;
                return <td key={col}>{cellText(codebook, col, raw)}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>

      {remaining > 0 && (
        <div className="dashboard-table-more">
          <button
            type="button"
            className="dashboard-table-more-btn"
            onClick={() => setVisible((v) => v + PAGE_SIZE)}
          >
            טען עוד {Math.min(PAGE_SIZE, remaining).toLocaleString()}
          </button>
          <span className="dashboard-table-more-count">
            {shown.length.toLocaleString()} מתוך {rowIndices.length.toLocaleString()}
          </span>
        </div>
      )}
    </>
  );
}
