import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../lib/auth';
import { formatTs, scopeLabel, setPersonName } from '../access/api';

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
 * who already signed in or tried to enter. The add form at the top is for
 * granting before someone's first sign-in.
 *
 * The owner can also rename anyone: the name shows everywhere in place of the
 * one SSO sends, and clearing it goes back to SSO's.
 */

type Level = '' | 'user' | 'admin';

type Grant = {
  identifier: string;
  displayName: string | null;
  ssoName: string | null;
  customName: boolean;
  local: boolean;
  owner: boolean;
  admin: string[];
  user: { scope: string; grantedBy: string }[];
  seeded: boolean;
  updatedAt: number | null;
};

type Seen = {
  identifier: string; displayName: string | null; ssoName: string | null;
  customName: boolean; local: boolean; lastSeen: number | null;
};

type Row = {
  identifier: string; displayName: string | null; ssoName: string | null; customName: boolean;
  local: boolean; owner: boolean; levels: Record<string, Level>; seeded: boolean;
};

/** Rows shown at once; search narrows the rest. */
const MAX_ROWS = 200;

function rowOf(g: Grant): Row {
  const levels: Record<string, Level> = {};
  for (const u of g.user) levels[u.scope] = 'user';
  for (const s of g.admin) levels[s] = 'admin';
  return {
    identifier: g.identifier, displayName: g.displayName, ssoName: g.ssoName, customName: g.customName,
    local: g.local, owner: g.owner, levels, seeded: g.seeded,
  };
}

export function AccessCard() {
  const { identifier: myId, sessionSecretConfigured, identityClaim } = useAuth();
  const [scopes, setScopes] = useState<string[]>([]);
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [seen, setSeen] = useState<Seen[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Row>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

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
        out.push({
          identifier: s.identifier, displayName: s.displayName, ssoName: s.ssoName, customName: s.customName,
          local: s.local, owner: false, levels: {}, seeded: false,
        });
      }
    }
    for (const d of Object.values(drafts)) if (!out.some((r) => r.identifier === d.identifier)) out.push(d);
    return out.map((r) => drafts[r.identifier] ?? r);
  }, [grants, seen, drafts]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hits = q
      ? rows.filter((r) => r.identifier.includes(q) || (r.displayName ?? '').toLowerCase().includes(q))
      : rows;
    return { total: hits.length, rows: hits.slice(0, MAX_ROWS) };
  }, [rows, query]);

  const edit = (r: Row, patch: Partial<Row>) => setDrafts((d) => ({ ...d, [r.identifier]: { ...r, ...patch } }));

  const request = async (who: string, call: () => Promise<Response>) => {
    setBusy(who); setError(null);
    try {
      const res = await call();
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error?.message ?? `(${res.status})`);
      apply(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const save = (r: Row) => request(r.identifier, () => fetch('/api/flightdebrief/auth/grants', {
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
  }));

  const remove = (r: Row) => {
    if (!window.confirm(`להסיר את כל ההרשאות של ${r.displayName ?? r.identifier}?`)) return;
    void request(r.identifier, () => fetch(`/api/flightdebrief/auth/grants/${encodeURIComponent(r.identifier)}`, {
      method: 'DELETE', credentials: 'same-origin',
    }));
  };

  const saveName = async () => {
    if (!renaming) return;
    const { id, name } = renaming;
    setBusy(id); setError(null);
    try {
      await setPersonName(id, name);
      setRenaming(null);
      // Refresh names without dropping unsaved permission edits elsewhere.
      const res = await fetch('/api/flightdebrief/auth/grants', { credentials: 'same-origin' });
      const body = await res.json();
      if (res.ok) {
        setGrants(body.grants); setSeen(body.seen);
        setDrafts((d) => {
          if (!d[id]) return d;
          const fresh = [...body.grants, ...body.seen].find((x: { identifier: string }) => x.identifier === id);
          return { ...d, [id]: { ...d[id], displayName: fresh?.displayName ?? null, customName: !!name.trim() } };
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  /** Grants straight away, on top of whatever the person already has. */
  const addPerson = async (id: string, name: string, level: 'user' | 'admin', picked: string[]): Promise<boolean> => {
    const existing = rows.find((r) => r.identifier === id);
    const levels: Record<string, Level> = { ...(existing?.levels ?? {}) };
    for (const s of picked) if (levels[s] !== 'admin') levels[s] = level;
    setBusy(id); setError(null);
    try {
      const res = await fetch('/api/flightdebrief/auth/grants', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          identifier: id,
          displayName: existing?.displayName ?? null,
          owner: existing?.owner ?? false,
          admin: scopes.filter((s) => levels[s] === 'admin'),
          user: scopes.filter((s) => levels[s] === 'user'),
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error?.message ?? `(${res.status})`);
      if (name.trim()) await setPersonName(id, name.trim());
      await load();
      setQuery(id);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="db-card">
      {!sessionSecretConfigured && (
        <div className="dc-error">
          FLYTICS_SESSION_SECRET אינו מוגדר — חיבורים יתנתקו בכל הפעלה מחדש של השרת.
        </div>
      )}
      <p className="db-hint" style={{ marginTop: 0 }}>
        לכל אדם ולכל מודול / פלטפורמה: ללא, משתמש, או מנהל. מנהל מעניק הרשאות משתמש מתוך כפתור "מנהל" במודול.
        הזיהוי לפי <span dir="ltr">{identityClaim ?? '(auto)'}</span>.
      </p>

      {scopes.length > 0 && (
        <AddPerson scopes={scopes} busy={busy !== null} onAdd={addPerson} />
      )}

      {error && <div className="dc-error">{error}</div>}

      <div className="dc-actions access-toolbar">
        <input type="search" className="db-input" placeholder="חיפוש לפי שם או מזהה"
          value={query} onChange={(e) => setQuery(e.target.value)} />
        {query && <button type="button" className="dc-btn" onClick={() => setQuery('')}>ניקוי חיפוש</button>}
      </div>
      {grants === null && !error && <div className="db-hint">טוען…</div>}

      {grants !== null && (
        <>
          <p className="db-hint">
            {shown.total > MAX_ROWS
              ? `מוצגים ${MAX_ROWS} מתוך ${shown.total.toLocaleString('he-IL')} — חפשו כדי לצמצם.`
              : `${shown.total.toLocaleString('he-IL')} אנשים.`}
          </p>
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
                {shown.rows.map((r) => {
                  const dirty = !!drafts[r.identifier];
                  const locked = r.seeded || r.identifier === myId?.toLowerCase();
                  const lastSeen = seen.find((s) => s.identifier === r.identifier)?.lastSeen;
                  return (
                    <tr key={r.identifier} className={dirty ? 'dirty' : ''}>
                      <td className="access-person">
                        {renaming?.id === r.identifier ? (
                          <div className="manager-grant">
                            <input type="text" className="db-input" value={renaming.name} autoFocus
                              placeholder={r.ssoName ?? 'שם'}
                              onChange={(e) => setRenaming({ id: r.identifier, name: e.target.value })}
                              onKeyDown={(e) => { if (e.key === 'Enter') void saveName(); if (e.key === 'Escape') setRenaming(null); }} />
                            <button type="button" className="dc-btn dc-btn-primary" disabled={busy !== null}
                              onClick={() => void saveName()}>שמירה</button>
                            <button type="button" className="dc-btn" onClick={() => setRenaming(null)}>ביטול</button>
                          </div>
                        ) : (
                          <div className="access-name">
                            <span>{r.displayName ?? '—'}</span>
                            <button type="button" className="manager-chip-remove access-rename"
                              title={r.customName && r.ssoName ? `השם מה-SSO: ${r.ssoName}` : 'שינוי שם תצוגה'}
                              onClick={() => setRenaming({ id: r.identifier, name: r.customName ? (r.displayName ?? '') : '' })}>
                              שינוי שם
                            </button>
                          </div>
                        )}
                        <div className="db-hint" dir="ltr">{r.identifier}</div>
                        {r.customName && r.ssoName && <div className="db-hint">ב-SSO: {r.ssoName}</div>}
                        {r.local && <div className="db-hint">חשבון שם משתמש וסיסמה</div>}
                        {r.seeded && <div className="db-hint">בעלים קבוע (FLYTICS_OWNERS)</div>}
                        {!grants.some((g) => g.identifier === r.identifier) && lastSeen && (
                          <div className="db-hint">כניסה אחרונה: {formatTs(lastSeen)}</div>
                        )}
                      </td>
                      <td>
                        <input type="checkbox" checked={r.owner} disabled={locked || r.local || busy !== null}
                          title={r.local ? 'חשבון סיסמה אינו יכול להיות בעלים' : undefined}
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
                            {!locked && grants.some((g) => g.identifier === r.identifier) && (
                              <button type="button" className="dc-btn" disabled={busy !== null}
                                onClick={() => remove(r)}>הסרה</button>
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
        </>
      )}
    </div>
  );
}

/**
 * Grant by the identifier SSO sends (an email address or a personal number),
 * before the person's first sign-in — the same as the מנהל pane's form, plus
 * the level and a name.
 */
function AddPerson({ scopes, busy, onAdd }: {
  scopes: string[];
  busy: boolean;
  onAdd: (id: string, name: string, level: 'user' | 'admin', picked: string[]) => Promise<boolean>;
}) {
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [level, setLevel] = useState<'user' | 'admin'>('user');
  const [picked, setPicked] = useState<string[]>([]);
  const value = id.trim().toLowerCase();
  const submit = () => {
    if (!value || picked.length === 0) return;
    void onAdd(value, name, level, picked).then((ok) => {
      if (ok) { setId(''); setName(''); setPicked([]); }
    });
  };
  return (
    <div className="access-add">
      <h3 className="manager-section" style={{ marginTop: 0 }}>הוספה לפי מזהה SSO</h3>
      <div className="manager-grant">
        <input type="text" className="db-input manager-add-input" dir="ltr" placeholder="מייל או מספר אישי"
          value={id} onChange={(e) => setId(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
        <input type="text" className="db-input manager-add-input" placeholder="שם (לא חובה)"
          value={name} onChange={(e) => setName(e.target.value)} />
        <select className="db-input access-add-level" value={level} onChange={(e) => setLevel(e.target.value as 'user' | 'admin')}>
          <option value="user">משתמש</option>
          <option value="admin">מנהל</option>
        </select>
      </div>
      <div className="manager-grant access-add-scopes">
        {scopes.map((s) => (
          <label key={s} className="manager-check">
            <input type="checkbox" checked={picked.includes(s)}
              onChange={(e) => setPicked(e.target.checked ? [...picked, s] : picked.filter((x) => x !== s))} />
            {scopeLabel(s)}
          </label>
        ))}
        <button type="button" className="access-link"
          onClick={() => setPicked(picked.length === scopes.length ? [] : scopes)}>
          {picked.length === scopes.length ? 'ניקוי' : 'בחירת הכל'}
        </button>
      </div>
      <button type="button" className="dc-btn dc-btn-primary" disabled={busy || !value || picked.length === 0}
        onClick={submit}>הוספה</button>
    </div>
  );
}
