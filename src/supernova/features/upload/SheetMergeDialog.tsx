import { useMemo, useState } from 'react';
import type { ExcelSheetInfo } from '../../lib/excel/parseWorkbook';
import {
  classifySheetRole,
  isTelemetryNavigationPair,
} from '../../lib/excel/mergeSheetsByTime';

type Props = {
  fileName: string;
  sheets: ExcelSheetInfo[];
  onConfirm: (selectedSheetNames: string[]) => void;
  onCancel: () => void;
};

/**
 * Lets the user pick which workbook sheets to merge into a single dataset.
 *
 * Default selection: every sheet whose headers match (or share a strong
 * overlap with) the first sheet — this is the common Excel pattern where a
 * single flight is split across day/segment sheets. If headers diverge wildly
 * we still pre-check the first sheet so the user only has to opt the rest in.
 */
export function SheetMergeDialog({ fileName, sheets, onConfirm, onCancel }: Props) {
  const defaults = useMemo(() => buildDefaultSelection(sheets), [sheets]);
  const [selected, setSelected] = useState<Record<string, boolean>>(defaults);

  const selectedCount = useMemo(
    () => sheets.filter((s) => selected[s.name]).length,
    [sheets, selected],
  );
  const totalRows = useMemo(
    () => sheets.reduce((acc, s) => acc + (selected[s.name] ? s.rowCount : 0), 0),
    [sheets, selected],
  );
  const headerOverlap = useMemo(() => describeHeaderOverlap(sheets, selected), [sheets, selected]);
  const selectedNames = useMemo(
    () => sheets.filter((s) => selected[s.name]).map((s) => s.name),
    [sheets, selected],
  );
  const timeJoinPair = useMemo(
    () => isTelemetryNavigationPair(sheets, selectedNames),
    [sheets, selectedNames],
  );
  const outputRowCount = useMemo(() => {
    if (timeJoinPair) {
      const tel = sheets.find((s) => s.name === timeJoinPair.telemetry);
      return tel?.rowCount ?? 0;
    }
    return totalRows;
  }, [timeJoinPair, sheets, totalRows]);

  const toggleAll = (value: boolean) => {
    const next: Record<string, boolean> = {};
    for (const s of sheets) next[s.name] = value;
    setSelected(next);
  };

  return (
    <div className="schema-dialog-overlay">
      <div className="schema-dialog sheet-dialog">
        <div className="sd-header">
          <div>
            <div className="sd-title">Choose sheets to merge</div>
            <div className="sd-subtitle">
              {fileName} · {sheets.length} sheet{sheets.length === 1 ? '' : 's'} found
            </div>
          </div>
          <button className="sd-close" onClick={onCancel}>×</button>
        </div>

        <div className="sd-body">
          <div className="sd-intro">
            {timeJoinPair ? (
              <>
                Telemetry and Navigations are merged <strong>by time</strong>:
                each telemetry row is paired with the navigation row whose
                timestamp is closest (ties use the latest navigation time).
                Output has one row per telemetry sample.
              </>
            ) : (
              <>
                Tick the sheets to stitch into one flight. Rows are concatenated
                in selection order; headers are unioned (missing columns become
                blank).
              </>
            )}
          </div>

          <div className="sheet-dialog-toolbar">
            <button className="sd-btn sd-btn-ghost" onClick={() => toggleAll(true)}>
              Select all
            </button>
            <button className="sd-btn sd-btn-ghost" onClick={() => toggleAll(false)}>
              Clear
            </button>
            <span className="sheet-dialog-status">
              {selectedCount} of {sheets.length} selected ·{' '}
              {outputRowCount.toLocaleString()} output row{outputRowCount === 1 ? '' : 's'}
            </span>
          </div>

          <table className="sd-table">
            <thead>
              <tr>
                <th style={{ width: 36 }}></th>
                <th>Sheet</th>
                <th>Rows</th>
                <th>Columns</th>
                <th>Header preview</th>
              </tr>
            </thead>
            <tbody>
              {sheets.map((s) => {
                const role = classifySheetRole(s.name, s.headers);
                const roleLabel =
                  role === 'telemetry'
                    ? 'Telemetry'
                    : role === 'navigation'
                      ? 'Navigation'
                      : null;
                return (
                <tr key={s.name} className={selected[s.name] ? '' : 'sd-row-ignored'}>
                  <td>
                    <input
                      type="checkbox"
                      checked={!!selected[s.name]}
                      onChange={(e) =>
                        setSelected((cur) => ({ ...cur, [s.name]: e.target.checked }))
                      }
                    />
                  </td>
                  <td className="sd-col-name">
                    {s.name}
                    {roleLabel && (
                      <span className="sheet-role-tag"> · {roleLabel}</span>
                    )}
                  </td>
                  <td>{s.rowCount.toLocaleString()}</td>
                  <td>{s.columnCount.toLocaleString()}</td>
                  <td className="sd-col-example" title={s.headers.join(', ')}>
                    {s.headers.slice(0, 5).join(', ')}
                    {s.headers.length > 5 ? ` … (+${s.headers.length - 5})` : ''}
                  </td>
                </tr>
              );
              })}
            </tbody>
          </table>

          {headerOverlap.warning && (
            <div className="sd-warning">⚠ {headerOverlap.warning}</div>
          )}
        </div>

        <div className="sd-footer">
          <div className="sd-summary">
            {timeJoinPair
              ? `Time-joined dataset · ${outputRowCount.toLocaleString()} rows · ${headerOverlap.unionSize} columns`
              : `Will produce one dataset · ${headerOverlap.unionSize} unique column${headerOverlap.unionSize === 1 ? '' : 's'}`}
          </div>
          <div className="sd-actions">
            <button className="sd-btn sd-btn-ghost" onClick={onCancel}>Cancel</button>
            <button
              className="sd-btn sd-btn-primary"
              disabled={selectedCount === 0}
              onClick={() =>
                onConfirm(sheets.filter((s) => selected[s.name]).map((s) => s.name))
              }
            >
              Continue
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function buildDefaultSelection(sheets: ExcelSheetInfo[]): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (sheets.length === 0) return out;

  if (sheets.length === 2) {
    const names = sheets.map((s) => s.name);
    if (isTelemetryNavigationPair(sheets, names)) {
      for (const s of sheets) out[s.name] = true;
      return out;
    }
  }

  const telNavNames = sheets
    .filter((s) => {
      const r = classifySheetRole(s.name, s.headers);
      return r === 'telemetry' || r === 'navigation';
    })
    .map((s) => s.name);
  if (telNavNames.length === 2 && isTelemetryNavigationPair(sheets, telNavNames)) {
    for (const s of sheets) out[s.name] = telNavNames.includes(s.name);
    return out;
  }

  const first = sheets[0]!;
  const firstSet = new Set(first.headers.map((h) => h.toLowerCase()));
  for (const s of sheets) {
    if (s === first) {
      out[s.name] = true;
      continue;
    }
    const overlap = s.headers.filter((h) => firstSet.has(h.toLowerCase())).length;
    const ratio = first.headers.length === 0 ? 0 : overlap / first.headers.length;
    out[s.name] = ratio >= 0.5;
  }
  return out;
}

function describeHeaderOverlap(
  sheets: ExcelSheetInfo[],
  selected: Record<string, boolean>,
): { warning: string | null; unionSize: number } {
  const picks = sheets.filter((s) => selected[s.name]);
  const union = new Set<string>();
  for (const s of picks) for (const h of s.headers) union.add(h);
  if (picks.length <= 1) return { warning: null, unionSize: union.size };

  let allMatch = true;
  const firstHeaders = new Set(picks[0]!.headers);
  for (const s of picks.slice(1)) {
    if (s.headers.length !== firstHeaders.size) { allMatch = false; break; }
    for (const h of s.headers) if (!firstHeaders.has(h)) { allMatch = false; break; }
    if (!allMatch) break;
  }

  if (allMatch) return { warning: null, unionSize: union.size };
  return {
    warning: 'Selected sheets have different columns. Missing values will be blank in the merged dataset.',
    unionSize: union.size,
  };
}
