import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../lib/auth';
import { formatTs, scopeLabel } from '../access/api';

/**
 * Who may enter what. Owner-only, and enforced on the server — this screen
 * only ever shows what the backend already agreed to show.
 *
 * Every module is locked by default. Per person and per scope (a map module,
 * or one Flight Debrief platform) the owner picks: nothing, user, or admin.
 * Admins can later grant user rights on their own scopes from the module's
 * "מנהל" button; only the owner creates admins and owners.
 *
 * Access is granted to an **identifier**, not an email address (smart-card
 * sign-in often has no email claim), so the main way in is to pick someone
 * who already signed in or tried to enter. The free-text box stays for
 * granting before someone's first sign-in.
 */

type Level = '' | 'user' | 'admin';

type Grant = {
  identifier: string;
  displayName: string | null;
  owner: boolean;
  admin: string[];
  user: { scope: string; grantedBy: string }[];
  seeded: boolean;
  updatedAt: number | null;
};

type Seen = { identifier: string; displayName: string | null; lastSeen: number };

type Row = { identifier: string; displayName: string | null; owner: boolean; levels: Record<string, Level>; seeded: boolean };

function rowOf(g: Grant): Row {
  const levels: Record<string, Level> = {};
  for (const u of g.user) levels[u.scope] = 'user';
  for (const s of g.admin) levels[s] = 'admin';
  return { identifier: g.identifier, displayName: g.displayName, owner: g.owner, levels, seeded: g.seeded };
}

export function AccessCard() {
  const { identifier: myId, sessionSecretConfigured, identityClaim } = useAuth();
  const [scopes, setScopes] = useState<string[]>([]);
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [seen, setSeen] = useState<Seen[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Row>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [manual, setManual] = useState('');

  const apply = useCallback((body: { scopes?: string[]; grants?: Grant[]; seen?: Seen[] }) => {
    if (body.scopes) setScopes(body.scopes);
    if (body.grants) setGrants(body.grants);
    if (body.seen) setSeen(body.seen);
    setDrafts({});
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/flightdebrief/auth/grants', { credentials: 'same-origin' });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error?.message ?? `(${res.status})`);
      apply(body);
    } catch (e) {
      setError(`טעינת ההרשאות נכשלה: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [apply]);
  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(() => {
    const out: Row[] = (grants ?? []).map(rowOf);
    const have = new Set(out.map((r) => r.identifier));
    for (const s of seen) {
      if (!have.has(s.identifier)) {
        out.push({ identifier: s.identifier, displayName: s.displayName, owner: false, levels: {}, seeded: false });
      }
    }
    for (const d of Object.values(drafts)) if (!out.some((r) => r.identifier === d.identifier)) out.push(d);
    return out.map((r) => drafts[r.identifier] ?? r);
  }, [grants, seen, drafts]);

  const edit = (r: Row, patch: Partial<Row>) => setDrafts((d) => ({ ...d, [r.identifier]: { ...r, ...patch } }));

  const save = async (r: Row) => {
    setBusy(r.identifier); setError(null);
    try {
      const res = await fetch('/api/flightdebrief/auth/grants', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          identifier: r.identifier,
          displayName: r.displayName,
          owner: r.owner,
          admin: scopes.filter((s) => r.levels[s] === 'admin'),
          user: scopes.filter((s) => r.levels[s] === 'user'),
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error?.message ?? `(${res.status})`);
      apply(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (r: Row) => {
    if (!window.confirm(`להסיר את כל ההרשאות של ${r.displayName ?? r.identifier}?`)) return;
    setBusy(r.identifier); setError(null);
    try {
      const res = await fetch(`/api/flightdebrief/auth/grants/${encodeURIComponent(r.identifier)}`, {
        method: 'DELETE', credentials: 'same-origin',
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error?.message ?? `(${res.status})`);
      apply(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const addManual = () => {
    const id = manual.trim().toLowerCase();
    if (!id) return;
    setDrafts((d) => ({ ...d, [id]: { identifier: id, displayName: null, owner: false, levels: {}, seeded: false } }));
    setManual('');
  };

  return (
    <div className="db-card">
      {!sessionSecretConfigured && (
        <div className="dc-error">
          FLYTICS_SESSION_SECRET אינו מוגדר — חיבורים יתנתקו בכל הפעלה מחדש של השרת.
        </div>
      )}
      <p className="db-hint" style={{ marginTop: 0 }}>
        כל המודולים נעולים כברירת מחדל. לכל אדם ולכל מודול / פלטפורמה: ללא, משתמש, או מנהל.
        מנהל מעניק הרשאות משתמש מתוך כפתור "מנהל" במודול. הזיהוי לפי
        <span dir="ltr"> {identityClaim ?? '(auto)'}</span>.
      </p>

      {error && <div className="dc-error">{error}</div>}
      {grants === null && !error && <div className="db-hint">טוען…</div>}

      {grants !== null && (
        <div className="access-grid-wrap">
          <table className="manager-table access-grid">
            <thead>
              <tr>
                <th>אדם</th>
                <th>בעלים</th>
                {scopes.map((s) => <th key={s}>{scopeLabel(s)}</th>)}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const dirty = !!drafts[r.identifier];
                const locked = r.seeded || r.identifier === myId?.toLowerCase();
                return (
                  <tr key={r.identifier} className={dirty ? 'dirty' : ''}>
                    <td>
                      <div>{r.displayName ?? '—'}</div>
                      <div className="db-hint" dir="ltr">{r.identifier}</div>
                      {r.seeded && <div className="db-hint">בעלים קבוע (FLYTICS_OWNERS)</div>}
                    </td>
                    <td>
                      <input type="checkbox" checked={r.owner} disabled={locked || busy !== null}
                        onChange={(e) => edit(r, { owner: e.target.checked })} />
                    </td>
                    {scopes.map((s) => (
                      <td key={s}>
                        <select className="db-input" value={r.owner ? 'admin' : (r.levels[s] ?? '')}
                          disabled={r.owner || r.seeded || busy !== null}
                          onChange={(e) => edit(r, { levels: { ...r.levels, [s]: e.target.value as Level } })}>
                          <option value="">—</option>
                          <option value="user">משתמש</option>
                          <option value="admin">מנהל</option>
                        </select>
                      </td>
                    ))}
                    <td>
                      {!r.seeded && (
                        <div style={{ display: 'flex', gap: '0.35rem' }}>
                          <button type="button" className="dc-btn dc-btn-primary" disabled={!dirty || busy !== null}
                            onClick={() => void save(r)}>{busy === r.identifier ? 'שומר…' : 'שמירה'}</button>
                          {!locked && (grants.some((g) => g.identifier === r.identifier)) && (
                            <button type="button" className="dc-btn" disabled={busy !== null}
                              onClick={() => void remove(r)}>הסרה</button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="dc-actions">
        <input type="text" className="db-input" dir="ltr" placeholder="מזהה (לפני כניסה ראשונה)"
          value={manual} onChange={(e) => setManual(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') addManual(); }} />
        <button type="button" className="dc-btn" onClick={addManual} disabled={!manual.trim()}>הוספת אדם</button>
      </div>
      {seen.length > 0 && (
        <p className="db-hint">
          ברשימה גם {seen.length} אנשים שהתחברו ללא הרשאה. כניסה אחרונה: {formatTs(Math.max(...seen.map((s) => s.lastSeen)))}.
        </p>
      )}
    </div>
  );
}
