import { useCallback, useEffect, useState } from 'react';
import { fetchSplashEnabled, saveSplashEnabled } from '../flightdebrief/lib/api';

/**
 * The on/off switch for the startup animation (see components/SplashScreen.tsx).
 *
 * Saved server-side, so this is one decision for the whole deployment rather
 * than a per-browser preference — consistent with every other panel on this
 * screen. Saving immediately on toggle, with no "save" button, because there
 * is only one field and nothing to review before committing it.
 */
export function SplashCard() {
  const [enabled, setEnabled] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    // fetchSplashEnabled resolves `false` on any failure rather than throwing
    // (the app shell depends on that), so this card can't tell a real "off"
    // from an unreachable backend. It shows whatever it got and lets the next
    // save surface a genuine error.
    void fetchSplashEnabled().then((v) => { setEnabled(v); setLoaded(true); });
  }, []);

  const handleToggle = useCallback(async (next: boolean) => {
    setBusy(true); setError(null); setSaved(false);
    // Optimistic, so the checkbox responds at once; rolled back below if the
    // save is rejected.
    setEnabled(next);
    try {
      setEnabled(await saveSplashEnabled(next));
      setSaved(true);
    } catch (e) {
      setEnabled(!next);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  return (
    <div className="db-card">
      <label className="db-check">
        <input
          type="checkbox"
          checked={enabled}
          disabled={!loaded || busy}
          onChange={(e) => void handleToggle(e.target.checked)}
        />
        <span>
          הצג אנימציית פתיחה
          {/* .db-check styles a nested .db-hint as its own line — the label
              stays one short phrase and the explanation sits under it. */}
          <span className="db-hint">
            נגנית פעם אחת בכל כניסה לאפליקציה, לפני מסך הבחירה. ניתן לדלג עליה בלחיצה.
          </span>
        </span>
      </label>

      {error && <div className="dc-error">{error}</div>}
      {saved && !error && <div className="db-ok">ההגדרה נשמרה.</div>}
    </div>
  );
}
