import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchColumnMapping, fetchColumnDisplayNamesAdmin, saveColumnDisplayNames } from '../../lib/api';
import type { ProfileCsvResponse } from '../../lib/apiTypes';
import type { PlatformType } from '../../lib/types';

type Props = {
  platform: PlatformType;
  /** The shared column sample from ColumnConfigTabs' fetch panel — every
   * header shown here as soon as it's fetched, on top of whatever's already
   * mapped/saved. Null before the operator has fetched anything yet. */
  profile: ProfileCsvResponse | null;
};

/**
 * Lets the admin set a Hebrew display name for every column — a plain
 * two-column table (source column name, translation), backed entirely by the
 * saved JSON store. Applied everywhere a column name is shown to the user
 * (Personal Dashboard, the pop-out chart panel, the PDF report, and this
 * admin area's own column picker) — the app keeps using the raw column name
 * internally, this is presentation only.
 *
 * The column list is the union of: every column already mapped to a role or
 * explicitly ignored ("מיפוי עמודות" tab), every column with an already-saved
 * translation, and — once fetched — the shared DB column sample's headers, so
 * a fresh translation can be typed in before the mapping is even set up.
 */
export function ColumnDisplayNamesCard({ platform, profile }: Props) {
  const [columns, setColumns] = useState<string[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    Promise.all([fetchColumnMapping(platform), fetchColumnDisplayNamesAdmin(platform)])
      .then(([mapping, names]) => {
        // Also seeded from the display-names store itself, not just the
        // mapping — a label saved for a column that isn't (or isn't yet)
        // wired in the mapping is still genuinely saved and still affects
        // every real display surface via displayName(), so it must still get
        // a row here on reload instead of silently disappearing from the
        // admin UI while staying active.
        const cols = new Set<string>([
          ...Object.keys(mapping?.roleByColumn ?? {}),
          ...(mapping?.ignoredColumns ?? []),
          ...Object.keys(names.labelByColumn ?? {}),
        ]);
        // Merged into whatever's already there (functional update), not a
        // flat replace: the sibling effect below unions in the shared CSV
        // sample's headers, and this fetch is async — if it resolves AFTER
        // that effect already ran, a plain setColumns(...) here would
        // silently drop every unmapped column the sample just added.
        setColumns((prev) => [...new Set([...prev, ...cols])].sort((a, b) => a.localeCompare(b)));
        setLabels(names.labelByColumn);
        setLoaded(true);
      })
      .catch((e) => { setError(e instanceof Error ? e.message : String(e)); setLoaded(true); });
  }, [platform]);

  // Union in the shared DB fetch's headers every time a fresh sample arrives
  // (including if the operator re-fetches with a different flight later in
  // the same visit) — additive, never removes a column already here.
  useEffect(() => {
    if (!profile) return;
    setColumns((prev) => [...new Set([...prev, ...profile.headers])].sort((a, b) => a.localeCompare(b)));
  }, [profile]);

  const handleSave = useCallback(async () => {
    setBusy(true); setError(null); setSaved(false);
    try {
      const result = await saveColumnDisplayNames(labels, platform);
      setLabels(result.labelByColumn);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [labels, platform]);

  const visibleColumns = useMemo(() => {
    const term = filter.trim().toLowerCase();
    if (!term) return columns;
    return columns.filter((c) => c.toLowerCase().includes(term) || (labels[c] ?? '').includes(term));
  }, [columns, filter, labels]);

  if (loaded && columns.length === 0) {
    return (
      <div className="db-card">
        <div className="db-hint">
          עדיין אין עמודות ידועות — קרא את עמודות המקור למעלה כדי לקבל את רשימת
          השמות, או הגדר קודם את מיפוי העמודות בלשונית "מיפוי עמודות".
        </div>
      </div>
    );
  }

  return (
    <div className="db-card">
      <label className="db-field">
        <span className="db-label">חיפוש</span>
        <input
          className="db-input" dir="rtl" placeholder="סינון לפי שם עמודה או תרגום"
          value={filter} onChange={(e) => setFilter(e.target.value)}
        />
      </label>

      <table className="cm-table cm-names-table">
        <thead>
          <tr>
            <th className="cm-th-col">שם עמודה (מהנתונים)</th>
            <th className="cm-th-role">תרגום לעברית</th>
          </tr>
        </thead>
        <tbody>
          {visibleColumns.map((col) => (
            <tr key={col}>
              <td className="cm-cell-col" dir="ltr">{col}</td>
              <td className="cm-cell-role">
                <input
                  className="db-input" dir="rtl" placeholder={col}
                  value={labels[col] ?? ''}
                  disabled={!loaded}
                  onChange={(e) => {
                    const value = e.target.value;
                    setLabels((prev) => {
                      const next = { ...prev };
                      if (value.trim()) next[col] = value; else delete next[col];
                      return next;
                    });
                    setSaved(false);
                  }}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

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
