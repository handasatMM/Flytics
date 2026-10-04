import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchColumnCodebookAdmin, fetchColumnDisplayNamesAdmin, fetchColumnMapping, saveColumnCodebook } from '../../lib/api';
import type { ProfileCsvResponse } from '../../lib/apiTypes';
import type { PlatformType } from '../../lib/types';

type Props = {
  platform: PlatformType;
  /** The shared column sample from ColumnConfigTabs' fetch panel — every
   * header shown here as soon as it's fetched, on top of whatever's already
   * mapped/saved, same union ColumnDisplayNamesCard builds. Also the source
   * of the "example values" chips. Null before anything's been fetched. */
  profile: ProfileCsvResponse | null;
};

type Row = { rawValue: string; label: string };
type ColumnRows = Record<string, Row[]>;

function toColumnRows(labelsByColumn: Record<string, Record<string, string>>): ColumnRows {
  const out: ColumnRows = {};
  for (const [column, labels] of Object.entries(labelsByColumn)) {
    out[column] = Object.entries(labels).map(([rawValue, label]) => ({ rawValue, label }));
  }
  return out;
}

function toLabelsByColumn(rows: ColumnRows): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [column, entries] of Object.entries(rows)) {
    const labels: Record<string, string> = {};
    for (const { rawValue, label } of entries) {
      if (rawValue.trim() && label.trim()) labels[rawValue.trim()] = label;
    }
    if (Object.keys(labels).length > 0) out[column] = labels;
  }
  return out;
}

/**
 * The מילון (dictionary): pick a column, then say what each of its values
 * means — e.g. column "flight_mode", value "15" -> "אוטומטי". From then on,
 * wherever that column's data appears (the flight-mode legend, graphs, the
 * Personal Dashboard's tables/KPIs), the text shows instead of the raw code
 * — see lib/columnCodebook.ts. Every stat/threshold/chart computation keeps
 * using the actual raw values underneath; this is presentation only.
 *
 * Keyed by raw column name, same as "תרגום שמות עמודות" — any column the
 * DB/file has is pickable here, not only ones wired to an app role. A
 * master/detail layout: a searchable column list on one side, the selected
 * column's value->meaning rows on the other, with the column's own observed
 * values offered as one-click "quick add" chips.
 */
export function CodebookCard({ platform, profile }: Props) {
  const [columns, setColumns] = useState<string[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [rows, setRows] = useState<ColumnRows>({});
  const [selectedColumn, setSelectedColumn] = useState<string>('');
  const [search, setSearch] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setLoaded(false);
    Promise.all([fetchColumnMapping(platform), fetchColumnCodebookAdmin(platform), fetchColumnDisplayNamesAdmin(platform)])
      .then(([mapping, codebook, displayNames]) => {
        // Same union ColumnDisplayNamesCard builds, plus columns that already
        // carry a dictionary — a column dropped from the mapping later still
        // keeps its dictionary rows visible here instead of them silently
        // disappearing from the admin UI while staying inert.
        const cols = new Set<string>([
          ...Object.keys(mapping?.roleByColumn ?? {}),
          ...(mapping?.ignoredColumns ?? []),
          ...Object.keys(codebook.labelsByColumn ?? {}),
        ]);
        // Merged into whatever's already there (functional update), not a
        // flat replace — see the identical note in ColumnDisplayNamesCard.tsx:
        // the sibling effect below unions in the shared CSV sample's headers,
        // and this fetch is async, so resolving after it would otherwise
        // silently drop every unmapped column the sample just added.
        setColumns((prev) => [...new Set([...prev, ...cols])].sort((a, b) => a.localeCompare(b)));
        setNames(displayNames.labelByColumn ?? {});
        setRows(toColumnRows(codebook.labelsByColumn ?? {}));
        setLoaded(true);
      })
      .catch((e) => { setError(e instanceof Error ? e.message : String(e)); setLoaded(true); });
  }, [platform]);

  // Union in the shared DB fetch's headers every time a fresh sample arrives,
  // same as ColumnDisplayNamesCard — additive, never removes a column already here.
  useEffect(() => {
    if (!profile) return;
    setColumns((prev) => [...new Set([...prev, ...profile.headers])].sort((a, b) => a.localeCompare(b)));
  }, [profile]);

  const visibleColumns = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return columns;
    return columns.filter((c) => c.toLowerCase().includes(term) || (names[c] ?? '').toLowerCase().includes(term));
  }, [columns, search, names]);

  const columnLabel = useCallback((col: string) => names[col] ?? col, [names]);

  const examples = useMemo(() => {
    if (!selectedColumn || !profile) return [];
    const seen = profile.columns.find((c) => c.name === selectedColumn)?.examples ?? [];
    // Distinct values only. The sampled rows repeat the same reading constantly
    // (a boolean column is "FALSE" a hundred times over), and a dictionary can
    // define each value exactly once, so a chip per duplicate says nothing.
    //
    // It was also a correctness bug, not just noise: the chips were keyed by
    // the value itself, so repeated values produced duplicate React keys, and
    // duplicate keys stop React from reconciling the list properly — switching
    // columns left the previous column's chips on screen and appended the new
    // ones to them instead of replacing them.
    return Array.from(new Set(seen.map((v) => String(v))));
  }, [selectedColumn, profile]);

  const selectedRows = rows[selectedColumn] ?? [];
  const usedValues = useMemo(() => new Set(selectedRows.map((r) => r.rawValue)), [selectedRows]);

  const updateRow = (index: number, patch: Partial<Row>) => {
    setRows((prev) => {
      const list = [...(prev[selectedColumn] ?? [])];
      list[index] = { ...list[index], ...patch };
      return { ...prev, [selectedColumn]: list };
    });
    setSaved(false);
  };

  const addRow = (prefill?: string) => {
    setRows((prev) => ({
      ...prev,
      [selectedColumn]: [...(prev[selectedColumn] ?? []), { rawValue: prefill ?? '', label: '' }],
    }));
    setSaved(false);
  };

  const removeRow = (index: number) => {
    setRows((prev) => ({ ...prev, [selectedColumn]: (prev[selectedColumn] ?? []).filter((_, i) => i !== index) }));
    setSaved(false);
  };

  const handleSave = useCallback(async () => {
    setBusy(true); setError(null); setSaved(false);
    try {
      const result = await saveColumnCodebook(toLabelsByColumn(rows), platform);
      setRows(toColumnRows(result.labelsByColumn));
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [rows, platform]);

  if (loaded && columns.length === 0) {
    return (
      <div className="db-card">
        <div className="db-hint">
          עדיין אין עמודות ידועות — קרא את עמודות המקור למעלה כדי לקבל את רשימת
          העמודות, או הגדר קודם את מיפוי העמודות בלשונית "מיפוי עמודות".
        </div>
      </div>
    );
  }

  return (
    <div className="db-card codebook-card">
      <div className="codebook-layout" dir="rtl">
        <div className="codebook-picker-pane">
          <input
            className="dashboard-column-picker-search" dir="rtl" placeholder="חיפוש עמודה..."
            value={search} onChange={(e) => setSearch(e.target.value)}
          />
          <div className="dashboard-column-picker-list codebook-picker-list">
            {visibleColumns.map((col) => (
              <div
                key={col}
                role="button"
                className={`dashboard-column-picker-item codebook-picker-item ${selectedColumn === col ? 'selected' : ''}`}
                onClick={() => setSelectedColumn(col)}
              >
                <span className="codebook-picker-item-name">{columnLabel(col)}</span>
                {names[col] && <span className="codebook-picker-item-raw" dir="ltr">{col}</span>}
                {rows[col]?.length > 0 && <span className="codebook-picker-item-count">{rows[col].length}</span>}
              </div>
            ))}
            {visibleColumns.length === 0 && <div className="dashboard-column-picker-empty">אין עמודות תואמות</div>}
          </div>
        </div>

        <div className="codebook-editor-pane">
          {!selectedColumn ? (
            <div className="codebook-empty-state">
              בחר עמודה מהרשימה כדי להגדיר עבורה מילון — לכל ערך גולמי, המשמעות שתוצג במקומו.
            </div>
          ) : (
            <>
              <div className="codebook-editor-header">
                <div className="codebook-editor-title">{columnLabel(selectedColumn)}</div>
                {names[selectedColumn] && (
                  <div className="codebook-editor-subtitle" dir="ltr">{selectedColumn}</div>
                )}
              </div>

              {examples.length > 0 && (
                <div className="codebook-examples">
                  <span className="codebook-examples-label">ערכים שנראו בעמודה:</span>
                  {examples.slice(0, 8).map((ex) => (
                    <button
                      type="button" key={`${selectedColumn}:${ex}`} className="codebook-example-chip"
                      disabled={usedValues.has(ex)}
                      onClick={() => addRow(ex)}
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              )}

              <div className="codebook-rows">
                {selectedRows.length === 0 ? (
                  <div className="codebook-rows-empty">
                    אין עדיין ערכים במילון הזה — לחץ על ערך לדוגמה למעלה, או הוסף ערך ידנית.
                  </div>
                ) : (
                  selectedRows.map((row, i) => (
                    <div key={i} className="codebook-row">
                      <input
                        className="codebook-row-value" dir="ltr" placeholder="ערך"
                        value={row.rawValue}
                        disabled={!loaded}
                        onChange={(e) => updateRow(i, { rawValue: e.target.value })}
                      />
                      <span className="codebook-row-arrow" aria-hidden="true">←</span>
                      <input
                        className="codebook-row-label" dir="rtl" placeholder="משמעות (לדוגמה: אוטומטי)"
                        value={row.label}
                        disabled={!loaded}
                        onChange={(e) => updateRow(i, { label: e.target.value })}
                      />
                      <button
                        type="button" className="codebook-row-remove" onClick={() => removeRow(i)} title="הסר ערך"
                      >
                        ✕
                      </button>
                    </div>
                  ))
                )}
              </div>

              <button type="button" className="dc-btn dc-btn-ghost codebook-add-btn" onClick={() => addRow()} disabled={!loaded}>
                + הוסף ערך
              </button>
            </>
          )}
        </div>
      </div>

      {error && <div className="dc-error">{error}</div>}
      {saved && !error && <div className="db-ok">ההגדרות נשמרו.</div>}

      <div className="dc-actions">
        <button type="button" className="dc-btn dc-btn-primary" onClick={handleSave} disabled={busy || !loaded}>
          {busy ? 'שומר…' : 'שמור הגדרות'}
        </button>
      </div>
    </div>
  );
}
