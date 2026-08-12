import { useCallback, useEffect, useState } from 'react';
import { fetchAnalyticsConfig, saveAnalyticsConfig } from '../../../lib/matomo';
import type { AnalyticsConfig } from '../../../lib/matomo';

/** Blank config used until the server answers, so every input stays controlled
 *  (a value flipping from undefined to a string remounts it and loses focus). */
const EMPTY: AnalyticsConfig = {
  version: 1, updatedAt: null,
  enabled: false, baseUrl: '', siteId: '',
  scriptPath: 'matomo.js', trackerPath: 'matomo.php',
  trackAdmin: false, cookiesDisabled: false, respectDnt: true,
  heartbeatSec: 0, customPaq: '',
  configured: false, active: false, missing: [],
};

/**
 * Matomo settings for the admin page.
 *
 * The Matomo server is deployed separately and its address is not known when
 * this image is built, so every value it needs is typed here and stored on the
 * server — the same arrangement as the database settings, and for the same
 * reason: nothing in the closed environment can be fixed by editing a file.
 */
export function AnalyticsCard() {
  const [config, setConfig] = useState<AnalyticsConfig>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [reach, setReach] = useState<string | null>(null);

  useEffect(() => {
    fetchAnalyticsConfig()
      .then((c) => { if (c) setConfig(c); setLoaded(true); })
      .catch(() => setLoaded(true));
  }, []);

  const set = <K extends keyof AnalyticsConfig>(key: K, value: AnalyticsConfig[K]) =>
    setConfig((prev) => ({ ...prev, [key]: value }));

  const handleSave = useCallback(async () => {
    setBusy(true); setError(null); setSaved(false); setReach(null);
    try {
      setConfig(await saveAnalyticsConfig(config));
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [config]);

  /**
   * Asks the BROWSER to fetch matomo.js, because the browser is what has to
   * reach it. Testing this from the backend would prove the wrong thing: the
   * pod and the user's workstation are not on the same side of the network,
   * and the tracker only ever loads from the user's side.
   *
   * A cross-origin script gives no readable response, so this deliberately
   * checks only "did it load", which is the entire question.
   */
  const handleReachTest = useCallback(() => {
    setReach(null); setError(null);
    const base = config.baseUrl.endsWith('/') ? config.baseUrl : `${config.baseUrl}/`;
    if (!base.trim()) { setReach('לא הוגדרה כתובת.'); return; }

    const url = base + (config.scriptPath || 'matomo.js');
    const script = document.createElement('script');
    const done = (msg: string) => { setReach(msg); script.remove(); };
    script.src = url;
    script.onload = () => done(`נטען בהצלחה מ-${url}`);
    script.onerror = () => done(
      `לא הצלחתי לטעון את ${url} — בדוק שהשרת פעיל, שהכתובת נכונה, ושאין חסימת רשת. ` +
      'אם האפליקציה מוגשת ב-https ו-Matomo ב-http, הדפדפן יחסום את הטעינה.',
    );
    document.head.appendChild(script);
  }, [config.baseUrl, config.scriptPath]);

  const statusText = config.active
    ? 'פעיל — הדפדפן טוען את Matomo ושולח צפיות.'
    : config.enabled
      ? `מופעל אך חסרים שדות: ${config.missing.join(', ')}`
      : 'כבוי — לא נטען דבר ולא נשלחת שום בקשה.';

  return (
    <div className="db-card">
      {error && <div className="dc-error">{error}</div>}
      {saved && <div className="db-ok">ההגדרות נשמרו.</div>}

      <div className={`db-ok ${config.active ? '' : 'warn'}`}>{statusText}</div>

      <div className="db-group-title">הפעלה</div>

      <label className="db-check">
        <input
          type="checkbox" checked={config.enabled} disabled={!loaded}
          onChange={(e) => set('enabled', e.target.checked)}
        />
        <span>הפעל מדידת שימוש (Matomo)</span>
      </label>

      <div className="db-field">
        <span className="db-label">
          כתובת Matomo
          <span className="db-hint"> · הבסיס בלבד, למשל https://matomo.local/ — הנתיבים מתווספים אוטומטית</span>
        </span>
        <input
          className="db-input" dir="ltr" placeholder="https://matomo.local/"
          value={config.baseUrl} disabled={!loaded}
          onChange={(e) => set('baseUrl', e.target.value)}
        />
      </div>

      <div className="db-field">
        <span className="db-label">
          Site ID
          <span className="db-hint"> · המספר ש-Matomo נותן לאתר, לרוב 1</span>
        </span>
        <input
          className="db-input" dir="ltr" placeholder="1"
          value={config.siteId} disabled={!loaded}
          onChange={(e) => set('siteId', e.target.value)}
        />
      </div>

      <div className="dc-actions">
        <button type="button" className="dc-btn dc-btn-ghost" onClick={handleReachTest} disabled={!loaded}>
          בדוק גישה מהדפדפן
        </button>
      </div>
      {reach && <div className="db-hint">{reach}</div>}

      <div className="db-group-title">נתיבים</div>
      <div className="db-label db-sql-legend">
        ברירות המחדל של Matomo. שנה רק אם ההתקנה שלך מגישה אותם מכתובת אחרת.
      </div>

      <div className="db-field">
        <span className="db-label">נתיב הסקריפט</span>
        <input
          className="db-input" dir="ltr" placeholder="matomo.js"
          value={config.scriptPath} disabled={!loaded}
          onChange={(e) => set('scriptPath', e.target.value)}
        />
      </div>

      <div className="db-field">
        <span className="db-label">נתיב האיסוף</span>
        <input
          className="db-input" dir="ltr" placeholder="matomo.php"
          value={config.trackerPath} disabled={!loaded}
          onChange={(e) => set('trackerPath', e.target.value)}
        />
      </div>

      <div className="db-group-title">התנהגות ופרטיות</div>

      <label className="db-check">
        <input
          type="checkbox" checked={config.cookiesDisabled} disabled={!loaded}
          onChange={(e) => set('cookiesDisabled', e.target.checked)}
        />
        <span>ללא עוגיות — מבקרים נספרים היוריסטית, ואין צורך בהסכמה</span>
      </label>

      <label className="db-check">
        <input
          type="checkbox" checked={config.respectDnt} disabled={!loaded}
          onChange={(e) => set('respectDnt', e.target.checked)}
        />
        <span>כבד Do Not Track — משתמש שהפעיל זאת לא ייטען אצלו הסקריפט כלל</span>
      </label>

      <label className="db-check">
        <input
          type="checkbox" checked={config.trackAdmin} disabled={!loaded}
          onChange={(e) => set('trackAdmin', e.target.checked)}
        />
        <span>
          עקוב גם אחרי דף זה
          <span className="db-hint"> · כבוי כברירת מחדל: הפעלה תרשום את כתובת הדף הזה בדוחות</span>
        </span>
      </label>

      <div className="db-field">
        <span className="db-label">
          פעימת לב (שניות)
          <span className="db-hint"> · 0 = כבוי. מודד זמן שהייה אמיתי בעמוד; מותר 5–300</span>
        </span>
        <input
          className="db-input" dir="ltr" placeholder="0"
          value={String(config.heartbeatSec)} disabled={!loaded}
          onChange={(e) => set('heartbeatSec', Number(e.target.value.replace(/\D/g, '')) || 0)}
        />
      </div>

      <div className="db-field">
        <span className="db-label">
          פקודות _paq נוספות
          <span className="db-hint"> · שורה אחת לכל פקודה, במבנה JSON. למשל: ["setUserId","dispatcher"]</span>
        </span>
        <textarea
          className="db-sql" dir="ltr" rows={3}
          placeholder={'["setDomains",["*.example.local"]]'}
          value={config.customPaq} disabled={!loaded}
          onChange={(e) => set('customPaq', e.target.value)}
        />
      </div>

      <div className="dc-actions">
        <button type="button" className="dc-btn dc-btn-primary" onClick={handleSave} disabled={busy || !loaded}>
          {busy ? 'שומר…' : 'שמור הגדרות'}
        </button>
      </div>

      <div className="db-hint">
        השינוי חל על טעינת הדף הבאה — הסקריפט נטען פעם אחת בכניסה לאפליקציה.
      </div>
    </div>
  );
}
