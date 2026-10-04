import { useCallback, useEffect, useState } from 'react';
import { fetchSupportLink, saveSupportLink } from '../flightdebrief/lib/api';

/**
 * Where the landing page's "לתמיכה" link points.
 *
 * Saved server-side, so it is one address for the whole deployment rather than
 * a per-browser preference — consistent with every other panel on this screen.
 * Left empty, the landing page renders no link at all: a support link that goes
 * nowhere is worse than none.
 *
 * The backend refuses anything that is not http://, https:// or mailto: — this
 * value ends up in an anchor's href on the page every user lands on, and this
 * screen has no authentication in front of it.
 */
export function SupportLinkCard() {
  const [url, setUrl] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void fetchSupportLink().then((v) => { setUrl(v); setLoaded(true); });
  }, []);

  const handleSave = useCallback(async () => {
    setBusy(true); setError(null); setSaved(false);
    try {
      setUrl(await saveSupportLink(url));
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [url]);

  return (
    <div className="db-card">
      <label className="db-field">
        <span className="db-label">
          כתובת התמיכה
          <span className="db-hint">
            {' '}· מופיעה כקישור "לתמיכה" בתחתית מסך הבחירה. ריק — הקישור לא יוצג כלל.
          </span>
        </span>
        <input
          type="text"
          className="db-input"
          dir="ltr"
          placeholder="https://… או mailto:support@example.com"
          value={url}
          disabled={!loaded || busy}
          onChange={(e) => { setUrl(e.target.value); setSaved(false); }}
        />
      </label>

      {error && <div className="dc-error">{error}</div>}
      {saved && !error && <div className="db-ok">ההגדרה נשמרה.</div>}

      <div className="dc-actions">
        <button type="button" className="dc-btn dc-btn-primary" onClick={handleSave} disabled={busy || !loaded}>
          {busy ? 'שומר…' : 'שמור הגדרות'}
        </button>
      </div>
    </div>
  );
}
