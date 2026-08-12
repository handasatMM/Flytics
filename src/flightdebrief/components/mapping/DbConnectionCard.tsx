import { useCallback, useEffect, useState } from 'react';
import { fetchDbConfig, saveDbConfig, testDbConnection } from '../../lib/api';
import type { DbConfig, DbTestResult } from '../../lib/apiTypes';

/** Blank config used until the server answers, so every input stays controlled
 * (a value flipping from undefined to a string remounts it and loses focus). */
const EMPTY: DbConfig = {
  version: 2, updatedAt: null,
  host: '', port: '443', user: '', password: '', httpScheme: 'https', verify: '', caCertPem: '', extraConnect: {},
  table: '', tailColumn: '', sessionColumn: '', wowColumn: '', timestampColumn: 'timestamp',
  searchSql: '', loadSql: '',
  maxFlightRows: 200000, maxSearchRows: 2000, queryTimeoutSec: 120,
  configured: false, missing: [],
};

type Field = { key: keyof DbConfig; label: string; hint?: string; type?: string; ltr?: boolean };

const CONNECTION_FIELDS: Field[] = [
  { key: 'host', label: 'Host', ltr: true },
  { key: 'port', label: 'Port', ltr: true },
  { key: 'user', label: 'Username', ltr: true },
  { key: 'password', label: 'Password', type: 'password', ltr: true },
  { key: 'httpScheme', label: 'http_scheme', hint: 'https / http', ltr: true },
  { key: 'verify', label: 'verify', hint: "true, false, או נתיב לתעודה — אפשר להדביק כמו בקוד: r'\\\\srv\\certs\\ca.pem'", ltr: true },
];

const IDENTIFIER_FIELDS: Field[] = [
  { key: 'table', label: 'טבלה (מלא)', hint: 'catalog.schema.table', ltr: true },
  { key: 'tailColumn', label: 'עמודת מספר זנב', hint: 'uav address', ltr: true },
  { key: 'sessionColumn', label: 'עמודת מספר גיחה', hint: 'session id', ltr: true },
  { key: 'wowColumn', label: 'עמודת משקל על גלגלים', hint: 'wow', ltr: true },
  { key: 'timestampColumn', label: 'עמודת חותמת זמן', hint: 'timestamp', ltr: true },
];

const LIMIT_FIELDS: Field[] = [
  { key: 'maxFlightRows', label: 'מקסימום שורות לגיחה', hint: 'עצירה קשיחה — מגן על מסד הנתונים', ltr: true },
  { key: 'maxSearchRows', label: 'מקסימום תוצאות חיפוש', ltr: true },
  { key: 'queryTimeoutSec', label: 'זמן קצוב לשאילתה (שניות)', ltr: true },
];

/**
 * Trino settings for the admin page.
 *
 * Every value the data fetching needs is here — connection, table and column
 * names, both SQL statements, and the safety limits — because the app ships as
 * an image that cannot be edited in the closed environment. If a query is
 * wrong on site it is corrected here, in the browser, and takes effect on the
 * next search.
 */
export function DbConnectionCard() {
  const [config, setConfig] = useState<DbConfig>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [test, setTest] = useState<DbTestResult | null>(null);
  const [testTail, setTestTail] = useState('');
  const [testSession, setTestSession] = useState('');
  // Free-form connect arguments, held as an ordered list so a half-typed key
  // doesn't collapse rows together while editing.
  const [extra, setExtra] = useState<{ key: string; value: string }[]>([]);
  const [certDragOver, setCertDragOver] = useState(false);
  const [certNote, setCertNote] = useState<string | null>(null);

  useEffect(() => {
    fetchDbConfig()
      .then((c) => {
        setConfig(c);
        setExtra(Object.entries(c.extraConnect ?? {}).map(([key, value]) => ({ key, value: String(value) })));
        setLoaded(true);
      })
      .catch((e) => { setError(e instanceof Error ? e.message : String(e)); setLoaded(true); });
  }, []);

  const set = (key: keyof DbConfig, value: string) =>
    setConfig((prev) => ({ ...prev, [key]: value }));

  /** The config as edited, including the free-form connect arguments. */
  const withExtra = useCallback((): DbConfig => ({
    ...config,
    extraConnect: Object.fromEntries(
      extra.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value]),
    ),
  }), [config, extra]);

  const handleSave = useCallback(async () => {
    setBusy(true); setError(null); setSaved(false); setTest(null);
    try {
      setConfig(await saveDbConfig(withExtra()));
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [withExtra]);

  /** Runs the real search SQL over the last 30 days for one tail. Proves the
   * connection, credentials, identifiers, SQL and aliases in one go — and
   * returns the rendered statement so a wrong name is visible immediately.
   *
   * Saves first, always. The test runs server-side against the STORED config,
   * so testing an edit that hadn't been saved silently re-tested the old
   * values — the form said one thing and the error reported another, which
   * reads as "I fixed it and nothing changed". */
  const handleTest = useCallback(async (query: 'search' | 'load') => {
    setBusy(true); setError(null); setTest(null);
    try {
      setConfig(await saveDbConfig(withExtra()));
      const today = new Date();
      const monthAgo = new Date(today.getTime() - 30 * 86_400_000);
      setTest(await testDbConnection({
        query,
        fromDate: monthAgo.toISOString().slice(0, 10),
        toDate: today.toISOString().slice(0, 10),
        tailNumber: testTail.trim(),
        sessionNumber: testSession.trim(),
        platformType: 'rotary',
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [withExtra, testTail, testSession]);

  /** Reads a dropped or chosen certificate file as text into the config.
   * A PEM certificate IS text, so nothing is uploaded — the content goes into
   * the settings like any other field and is written to disk server-side. */
  const readCertFile = useCallback(async (file: File) => {
    setCertNote(null);
    try {
      const text = await file.text();
      if (!text.includes('-----BEGIN CERTIFICATE-----')) {
        setCertNote(`הקובץ ${file.name} אינו PEM — הוא חייב להתחיל ב-----BEGIN CERTIFICATE-----`);
        return;
      }
      set('caCertPem', text);
      setCertNote(`נטען: ${file.name}`);
    } catch (e) {
      setCertNote(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const renderFields = (fields: Field[]) => fields.map((f) => (
    <label className="db-field" key={String(f.key)}>
      <span className="db-label">
        {f.label}
        {f.hint && <span className="db-hint"> · {f.hint}</span>}
      </span>
      <input
        className="db-input"
        dir={f.ltr ? 'ltr' : undefined}
        type={f.type ?? 'text'}
        value={String(config[f.key] ?? '')}
        onChange={(e) => set(f.key, e.target.value)}
        disabled={!loaded}
      />
    </label>
  ));

  return (
    <div className="db-card">
      <div className="db-status-row">
        <span className={`dc-status ${config.configured ? 'on' : 'off'}`}>
          {loaded ? (config.configured ? 'מוגדר' : 'לא מוגדר') : '…'}
        </span>
        {config.updatedAt && (
          <span className="dc-updated">עודכן {new Date(config.updatedAt * 1000).toLocaleString('he-IL')}</span>
        )}
      </div>

      {loaded && config.missing.length > 0 && (
        <div className="db-ok warn">חסרים שדות: <span dir="ltr">{config.missing.join(', ')}</span></div>
      )}

      <div className="db-group-title">התחברות</div>
      {renderFields(CONNECTION_FIELDS)}

      <div className="db-field">
        <span className="db-label">
          תעודת CA
          <span className="db-hint"> · גוררים לכאן קובץ PEM, או מדביקים את התוכן. גובר על שדה verify.</span>
        </span>
        <label
          className={`db-cert-drop ${certDragOver ? 'drag-over' : ''} ${config.caCertPem ? 'loaded' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setCertDragOver(true); }}
          onDragLeave={() => setCertDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setCertDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) readCertFile(file);
          }}
        >
          <input
            type="file" accept=".pem,.crt,.cer,.txt" style={{ display: 'none' }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) readCertFile(f); e.target.value = ''; }}
          />
          {config.caCertPem
            ? 'תעודה נטענה — גרור קובץ אחר כדי להחליף'
            : 'גרור לכאן קובץ תעודה (PEM) או לחץ לבחירה'}
        </label>
        {certNote && <div className="db-hint">{certNote}</div>}
        <textarea
          className="db-sql" dir="ltr" rows={config.caCertPem ? 4 : 2}
          placeholder="-----BEGIN CERTIFICATE-----"
          value={config.caCertPem} onChange={(e) => set('caCertPem', e.target.value)}
          disabled={!loaded}
        />
        {config.caCertPem && (
          <button type="button" className="db-add-pair" onClick={() => { set('caCertPem', ''); setCertNote(null); }}>
            הסר תעודה
          </button>
        )}
      </div>

      <div className="db-field">
        <span className="db-label">
          פרמטרים נוספים להתחברות
          <span className="db-hint"> · כל מה ש-trino.dbapi.connect מקבל: catalog, schema, timezone, max_attempts…</span>
        </span>
        {extra.map((row, i) => (
          <div className="db-pair" key={i}>
            <input
              className="db-input" dir="ltr" placeholder="שם הפרמטר"
              value={row.key}
              onChange={(e) => setExtra((p) => p.map((r, j) => (j === i ? { ...r, key: e.target.value } : r)))}
            />
            <input
              className="db-input" dir="ltr" placeholder="ערך"
              value={row.value}
              onChange={(e) => setExtra((p) => p.map((r, j) => (j === i ? { ...r, value: e.target.value } : r)))}
            />
            <button
              type="button" className="db-pair-remove" title="הסר"
              onClick={() => setExtra((p) => p.filter((_, j) => j !== i))}
            >×</button>
          </div>
        ))}
        <button
          type="button" className="db-add-pair"
          onClick={() => setExtra((p) => [...p, { key: '', value: '' }])}
        >+ הוסף פרמטר</button>
      </div>

      <div className="db-group-title">שמות טבלה ועמודות</div>
      {renderFields(IDENTIFIER_FIELDS)}

      <div className="db-group-title">שאילתות</div>
      <div className="db-label db-sql-legend">
        <code>{'{table}'}</code> <code>{'{tail_col}'}</code> <code>{'{session_col}'}</code>{' '}
        <code>{'{wow_col}'}</code> <code>{'{ts_col}'}</code> מוחלפים בשמות שהוגדרו למעלה.{' '}
        <code>:tail_number</code> <code>:start_date</code> <code>:end_date</code>{' '}
        <code>:session_id</code> מועברים כפרמטרים מקושרים — לא כטקסט.
      </div>

      <label className="db-field">
        <span className="db-label">שאילתה 1 — סינון גיחות (חייבת להחזיר tail_number, session_id, takeoff_time)</span>
        <textarea
          className="db-sql" dir="ltr" rows={11} disabled={!loaded}
          value={config.searchSql} onChange={(e) => set('searchSql', e.target.value)}
        />
      </label>

      <label className="db-field">
        <span className="db-label">שאילתה 2 — נתוני גיחה בודדת</span>
        <textarea
          className="db-sql" dir="ltr" rows={7} disabled={!loaded}
          value={config.loadSql} onChange={(e) => set('loadSql', e.target.value)}
        />
      </label>

      <div className="db-group-title">מגבלות בטיחות</div>
      {renderFields(LIMIT_FIELDS)}

      {error && <div className="dc-error">{error}</div>}
      {saved && !error && <div className="db-ok">ההגדרות נשמרו.</div>}
      {test && (
        <div className="db-ok">
          {test.query === 'load' ? 'שאילתת נתוני הגיחה' : 'שאילתת החיפוש'} עבדה — הוחזרו {test.rowCount} שורות
          {test.columns.length > 0 && <> · {test.columns.length} עמודות</>}
          <details className="db-details" open>
            <summary>ה-SQL שנשלח בפועל</summary>
            <pre dir="ltr">{test.renderedSql}</pre>
            {test.params.length > 0 && <pre dir="ltr">params: {test.params.join(' | ')}</pre>}
          </details>
          {test.columns.length > 0 && (
            <details className="db-details">
              <summary>שמות העמודות שחזרו</summary>
              <pre dir="ltr">{test.columns.join(', ')}</pre>
            </details>
          )}
          {test.preview.length > 0 && (
            <details className="db-details">
              <summary>שורות ראשונות</summary>
              <pre dir="ltr">
                {test.preview.map((r, i) => (
                  <div key={i}>{JSON.stringify(r)}</div>
                ))}
              </pre>
            </details>
          )}
        </div>
      )}

      <div className="dc-actions">
        <button type="button" className="dc-btn dc-btn-primary" onClick={handleSave} disabled={busy || !loaded}>
          {busy ? 'שומר…' : 'שמור הגדרות'}
        </button>
        <input
          className="db-input db-test-tail" dir="ltr" placeholder="מספר זנב"
          value={testTail} onChange={(e) => setTestTail(e.target.value)}
        />
        <input
          className="db-input db-test-tail" dir="ltr" placeholder="מספר גיחה"
          value={testSession} onChange={(e) => setTestSession(e.target.value)}
        />
        <button
          type="button" className="dc-btn dc-btn-ghost" onClick={() => handleTest('search')}
          disabled={busy || !config.configured || !testTail.trim()}
        >
          בדוק שאילתה 1
        </button>
        <button
          type="button" className="dc-btn dc-btn-ghost" onClick={() => handleTest('load')}
          disabled={busy || !config.configured || !testTail.trim() || !testSession.trim()}
        >
          בדוק שאילתה 2
        </button>
      </div>
    </div>
  );
}
