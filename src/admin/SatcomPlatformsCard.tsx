import { useCallback, useEffect, useState } from 'react';
import {
  fetchSatcomPlatforms, saveSatcomPlatforms, SATCOM_FORMAT_LABELS,
  type SatcomPlatform, type SatcomPlatformFormat,
} from '../lib/satcomPlatforms';

/**
 * The satcom module's platform buttons — display names and new platforms.
 *
 * Only the name is editable on an existing platform: its id is what saved
 * data and access grants point at, and its data format decides how its files
 * are read, so neither may change under it (the backend refuses both).
 */
export function SatcomPlatformsCard() {
  const [platforms, setPlatforms] = useState<SatcomPlatform[]>([]);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void fetchSatcomPlatforms().then((list) => {
      setPlatforms(list);
      setSavedIds(new Set(list.map((p) => p.id)));
      setLoaded(true);
    });
  }, []);

  const update = (id: string, patch: Partial<SatcomPlatform>) => {
    setPlatforms((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    setSaved(false);
  };

  const addPlatform = () => {
    let n = platforms.length + 1;
    while (platforms.some((p) => p.id === `platform${n}`)) n++;
    setPlatforms((list) => [...list, { id: `platform${n}`, name: `platform${n}`, format: 'single' }]);
    setSaved(false);
  };

  const handleSave = useCallback(async () => {
    setBusy(true); setError(null); setSaved(false);
    try {
      const list = await saveSatcomPlatforms(platforms);
      setPlatforms(list);
      setSavedIds(new Set(list.map((p) => p.id)));
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [platforms]);

  return (
    <div className="db-card">
      {platforms.map((p) => {
        const isNew = !savedIds.has(p.id);
        return (
          <div key={p.id} className="db-field">
            <span className="db-label">
              <span dir="ltr">{p.id}</span>
              <span className="db-hint"> · {SATCOM_FORMAT_LABELS[p.format]}</span>
            </span>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input
                type="text"
                className="db-input"
                placeholder="שם תצוגה"
                value={p.name}
                maxLength={60}
                disabled={!loaded || busy}
                onChange={(e) => update(p.id, { name: e.target.value })}
              />
              {isNew && (
                <>
                  <select
                    className="db-input"
                    value={p.format}
                    disabled={busy}
                    onChange={(e) => update(p.id, { format: e.target.value as SatcomPlatformFormat })}
                  >
                    {(Object.keys(SATCOM_FORMAT_LABELS) as SatcomPlatformFormat[]).map((f) => (
                      <option key={f} value={f}>{SATCOM_FORMAT_LABELS[f]}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="dc-btn"
                    disabled={busy}
                    onClick={() => setPlatforms((list) => list.filter((x) => x.id !== p.id))}
                  >
                    ביטול
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })}

      {error && <div className="dc-error">{error}</div>}
      {saved && !error && <div className="db-ok">ההגדרה נשמרה.</div>}

      <div className="dc-actions">
        <button type="button" className="dc-btn" onClick={addPlatform} disabled={!loaded || busy}>
          הוספת פלטפורמה
        </button>
        <button type="button" className="dc-btn dc-btn-primary" onClick={handleSave} disabled={busy || !loaded}>
          {busy ? 'שומר…' : 'שמור הגדרות'}
        </button>
      </div>
    </div>
  );
}
