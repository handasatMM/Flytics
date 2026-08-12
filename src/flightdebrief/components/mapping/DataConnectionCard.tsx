import { useCallback, useEffect, useRef, useState } from 'react';
import { clearColumnMapping, fetchColumnMapping, profileCsv, profileFromDb, saveColumnMapping } from '../../lib/api';
import type { ProfileCsvResponse, SavedColumnMapping } from '../../lib/apiTypes';
import { ColumnMappingDialog } from './ColumnMappingDialog';
import type { ColumnMappingResult } from './ColumnMappingDialog';

/**
 * The standing entry point for wiring the app to a data source.
 *
 * The mapping screen also opens on its own when an upload needs wiring, but
 * that's reactive — it only appears mid-upload, and never at all once a saved
 * mapping covers the file. This card is the deliberate way in: it shows
 * whether a connection exists, what it covers, and lets it be set up, revised,
 * or cleared at any time, independent of loading a flight.
 *
 * Configuring needs a file only as a sample of the column names — nothing is
 * imported, and the card says so, so picking a file here can't be mistaken for
 * loading a flight.
 */
export function DataConnectionCard() {
  const [mapping, setMapping] = useState<SavedColumnMapping | null>(null);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<ProfileCsvResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  // Identify one real flight to read columns from — the database equivalent of
  // picking a sample file.
  const [sampleTail, setSampleTail] = useState('');
  const [sampleSession, setSampleSession] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetchColumnMapping()
      .then((m) => { if (!cancelled) setMapping(m); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const handleSampleFile = useCallback(async (file: File) => {
    setReading(true);
    setError(null);
    try {
      setProfile(await profileCsv(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(false);
    }
  }, []);

  /** Same screen, same saved mapping — sourced from the database instead of a
   * file, so a database-loaded flight is wired exactly like an uploaded one. */
  const handleSampleFromDb = useCallback(async () => {
    setReading(true);
    setError(null);
    try {
      setProfile(await profileFromDb(sampleTail.trim(), sampleSession.trim()));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(false);
    }
  }, [sampleTail, sampleSession]);

  const handleSave = useCallback(async (result: ColumnMappingResult) => {
    setBusy(true);
    setError(null);
    try {
      setMapping(await saveColumnMapping(result));
      setProfile(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const handleClear = useCallback(async () => {
    if (!window.confirm('לנתק את חיבור הנתונים? העלאות הבאות יבקשו לשייך עמודות מחדש.')) return;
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
        {/* No title of its own: the card is always rendered inside a titled
            admin section, and repeating the name read as two headings. */}
        <div className="dc-header">
          <span className={`dc-status ${connected ? 'on' : 'off'}`}>
            {loading ? '…' : connected ? 'מחובר' : 'לא מוגדר'}
          </span>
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
            עדיין לא הוגדר חיבור. עד אז המערכת מנחשת את שיוך העמודות לבד בכל העלאה —
            מומלץ להגדיר חיבור פעם אחת כדי שהשיוך יהיה מדויק וקבוע.
          </div>
        )}

        {error && <div className="dc-error">{error}</div>}

        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,.xlsx"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleSampleFile(file);
            e.target.value = '';
          }}
        />

        <div className="dc-actions">
          <button
            type="button"
            className="dc-btn dc-btn-primary"
            onClick={() => fileInputRef.current?.click()}
            disabled={reading || busy}
          >
            {reading ? 'קורא עמודות…' : connected ? 'ערוך חיבור' : 'הגדר חיבור'}
          </button>
          {connected && (
            <button type="button" className="dc-btn dc-btn-ghost" onClick={handleClear} disabled={busy}>
              נתק
            </button>
          )}
        </div>

        <div className="dc-hint">
          בחר קובץ לדוגמה כדי לשייך את העמודות שלו לשדות המערכת. הקובץ לא ייטען.
        </div>

        <div className="dc-db-sample">
          <div className="dc-db-sample-title">או קרא את העמודות ממסד הנתונים</div>
          <div className="dc-db-sample-row">
            <input
              className="db-input" dir="ltr" placeholder="מספר זנב"
              value={sampleTail} onChange={(e) => setSampleTail(e.target.value)}
            />
            <input
              className="db-input" dir="ltr" placeholder="מספר גיחה"
              value={sampleSession} onChange={(e) => setSampleSession(e.target.value)}
            />
            <button
              type="button" className="dc-btn dc-btn-ghost"
              onClick={handleSampleFromDb}
              disabled={reading || busy || !sampleTail.trim() || !sampleSession.trim()}
            >
              קרא עמודות
            </button>
          </div>
          <div className="dc-hint">
            נקראות מעט שורות בלבד מגיחה אחת, רק כדי לזהות את שמות העמודות והטיפוסים.
          </div>
        </div>
      </div>

      {profile && (
        <ColumnMappingDialog
          mode="configure"
          profile={profile}
          busy={busy}
          error={error}
          onConfirm={handleSave}
          onCancel={() => { setProfile(null); setError(null); }}
        />
      )}
    </>
  );
}
