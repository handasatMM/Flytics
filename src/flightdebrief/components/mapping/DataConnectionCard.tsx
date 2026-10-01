import { useCallback, useEffect, useState } from 'react';
import { LogoLoaderInline } from '../../../components/LogoLoader';
import { clearColumnMapping, fetchColumnMapping, saveColumnMapping } from '../../lib/api';
import type { ProfileCsvResponse, SavedColumnMapping } from '../../lib/apiTypes';
import type { PlatformType } from '../../lib/types';
import { ColumnMappingDialog } from './ColumnMappingDialog';
import type { ColumnMappingResult } from './ColumnMappingDialog';

type Props = {
  platform: PlatformType;
  /** The shared column sample from ColumnConfigTabs' fetch panel — the
   * mapping module renders as soon as this exists. Null before the operator
   * has fetched anything yet. */
  profile: ProfileCsvResponse | null;
};

/**
 * The standing entry point for wiring the app to a data source.
 *
 * The column sample itself is read once per platform — from the database for
 * rotary/fixedWing/jet, from an uploaded CSV for sahron (see
 * ColumnConfigTabs' `source` prop and its DbFetchPanel/CsvFetchPanel) — and
 * shared with the "שמות בעברית" tab. This card doesn't care which source
 * produced the sample, only wires roles once one exists.
 */
export function DataConnectionCard({ platform, profile }: Props) {
  const [mapping, setMapping] = useState<SavedColumnMapping | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchColumnMapping(platform)
      .then((m) => { if (!cancelled) setMapping(m); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [platform]);

  const handleSave = useCallback(async (result: ColumnMappingResult) => {
    setBusy(true);
    setError(null);
    try {
      setMapping(await saveColumnMapping(result, platform));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [platform]);

  const handleClear = useCallback(async () => {
    if (!window.confirm('לנתק את חיבור הנתונים? טעינות גיחה הבאות יבקשו לשייך עמודות מחדש.')) return;
    setBusy(true);
    setError(null);
    try {
      await clearColumnMapping(platform);
      setMapping(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [platform]);

  const wireCount = mapping ? Object.keys(mapping.roleByColumn).length : 0;
  const connected = wireCount > 0;

  return (
    <>
      <div className="dc-card">
        <div className="dc-header">
          <span className={`dc-status ${connected ? 'on' : 'off'}`}>
            {loading ? <LogoLoaderInline size={16} /> : connected ? 'מחובר' : 'לא מוגדר'}
          </span>
          {connected && (
            <button type="button" className="dc-btn dc-btn-ghost" onClick={handleClear} disabled={busy}>
              נתק
            </button>
          )}
        </div>

        {loading ? (
          <div className="dc-body-note"><LogoLoaderInline label="בודק חיבור…" /></div>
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
          platform={platform}
          profile={profile}
          busy={busy}
          error={error}
          onConfirm={handleSave}
        />
      ) : (
        <div className="dc-card">
          <div className="dc-body-note">
            קרא את עמודות המקור למעלה כדי לראות את עמודות הקובץ ולהתחיל לשייך.
          </div>
        </div>
      )}
    </>
  );
}
