import { useCallback, useEffect, useState } from 'react';
import { clearColumnMapping, fetchColumnMapping, saveColumnMapping } from '../../lib/api';
import type { ProfileCsvResponse, SavedColumnMapping } from '../../lib/apiTypes';
import { ColumnMappingDialog } from './ColumnMappingDialog';
import type { ColumnMappingResult } from './ColumnMappingDialog';

type Props = {
  /** The shared DB column sample from ColumnConfigTabs' fetch panel — the
   * mapping module renders as soon as this exists. Null before the operator
   * has fetched anything yet. */
  profile: ProfileCsvResponse | null;
};

/**
 * The standing entry point for wiring the app to a data source.
 *
 * Deliberately DB-only, not file-upload: the app is configured to read real
 * flights from the database, so the one-to-one mapping's column-name side
 * must come from the database's own schema. The column sample itself is read
 * once, shared with the "שמות בעברית" tab, via ColumnConfigTabs' own fetch
 * panel — this card no longer has its own separate "read columns" action.
 */
export function DataConnectionCard({ profile }: Props) {
  const [mapping, setMapping] = useState<SavedColumnMapping | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchColumnMapping()
      .then((m) => { if (!cancelled) setMapping(m); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const handleSave = useCallback(async (result: ColumnMappingResult) => {
    setBusy(true);
    setError(null);
    try {
      setMapping(await saveColumnMapping(result));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const handleClear = useCallback(async () => {
    if (!window.confirm('לנתק את חיבור הנתונים? טעינות גיחה הבאות יבקשו לשייך עמודות מחדש.')) return;
    setBusy(true);
    setError(null);
    try {
      await clearColumnMapping();
      setMapping(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const wireCount = mapping ? Object.keys(mapping.roleByColumn).length : 0;
  const connected = wireCount > 0;

  return (
    <>
      <div className="dc-card">
        <div className="dc-header">
          <span className={`dc-status ${connected ? 'on' : 'off'}`}>
            {loading ? '…' : connected ? 'מחובר' : 'לא מוגדר'}
          </span>
          {connected && (
            <button type="button" className="dc-btn dc-btn-ghost" onClick={handleClear} disabled={busy}>
              נתק
            </button>
          )}
        </div>

        {loading ? (
          <div className="dc-body-note">בודק חיבור…</div>
        ) : connected ? (
          <div className="dc-summary">
            <div className="dc-summary-row">
              <span className="dc-summary-n">{wireCount}</span>
              <span className="dc-summary-k">שדות משויכים</span>
            </div>
            {mapping!.ignoredColumns.length > 0 && (
              <div className="dc-summary-row">
                <span className="dc-summary-n">{mapping!.ignoredColumns.length}</span>
                <span className="dc-summary-k">עמודות מוסתרות</span>
              </div>
            )}
            {mapping!.updatedAt && (
              <div className="dc-updated">
                עודכן {new Date(mapping!.updatedAt * 1000).toLocaleString('he-IL')}
              </div>
            )}
          </div>
        ) : (
          <div className="dc-body-note">
            עדיין לא הוגדר חיבור.
          </div>
        )}

        {error && <div className="dc-error">{error}</div>}
      </div>

      {profile ? (
        <ColumnMappingDialog
          profile={profile}
          busy={busy}
          error={error}
          onConfirm={handleSave}
        />
      ) : (
        <div className="dc-card">
          <div className="dc-body-note">
            לחץ על "קריאת עמודות ממסד הנתונים" למעלה כדי לראות את עמודות הקובץ ולהתחיל לשייך.
          </div>
        </div>
      )}
    </>
  );
}
