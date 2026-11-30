import { useCallback, useEffect, useMemo, useState } from 'react';
import { moduleOfScope, useAdminScopes, useAuth, type ModuleId } from '../lib/auth';
import {
  fetchManage, formatTs, scopeLabel, setUserRights,
  type ManageData, type TriedPerson,
} from './api';

type Props = {
  module: ModuleId;
  /** Flight Debrief only: opens its dictionaries page. */
  onOpenDictionary?: () => void;
};

const MAP_MODULES = ['satcom', 'supernova', 'groundcom'];

/**
 * "מנהל" — shown on a module's top bar to whoever administers something in it
 * (owners administer everything). Hidden for everyone else: a door into a room
 * you may not enter is worse than no door.
 */
export function ManagerButton({ module, onOpenDictionary }: Props) {
  const scopes = useAdminScopes(module);
  const [open, setOpen] = useState(false);
  if (scopes.length === 0) return null;
  return (
    <>
      <button type="button" className="back-btn manager-btn" onClick={() => setOpen(true)}>מנהל</button>
      {open && (
        <ManagerPanel
          module={module}
          onClose={() => setOpen(false)}
          onOpenDictionary={onOpenDictionary && (() => { setOpen(false); onOpenDictionary(); })}
        />
      )}
    </>
  );
}

function ManagerPanel({ module, onClose, onOpenDictionary }: Props & { onClose: () => void }) {
  const { adminScopes } = useAuth();
  const [data, setData] = useState<ManageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // What a grant can hand out: for a map module, user rights on every map
  // module this admin runs (all ticked by default, untick to narrow); for
  // Flight Debrief, the platforms they administer.
  const grantable = useMemo(
    () => adminScopes.filter((s) => (module === 'flightdebrief'
      ? moduleOfScope(s) === 'flightdebrief'
      : MAP_MODULES.includes(moduleOfScope(s)))),
    [adminScopes, module],
  );

  const load = useCallback(async () => {
    setError(null);
    try { setData(await fetchManage(module)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [module]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const change = async (who: string, name: string | null, add: string[], remove: string[]) => {
    setBusy(who); setError(null);
    try {
      await setUserRights(who, add, remove, name);
      await load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const grantedIds = new Set(data?.grantees.map((g) => g.identifier) ?? []);
  // Owners and admins get in without a user grant; someone let in every time
  // is not waiting for anything.
  const waiting = data?.tried.filter((p) =>
    !grantedIds.has(p.identifier) && Object.values(p.attempts).some((a) => !a.granted)) ?? [];

  return (
    <div className="manager-overlay" dir="rtl" role="dialog" aria-modal="true" aria-label="ניהול" onClick={onClose}>
      <div className="manager-modal" onClick={(e) => e.stopPropagation()}>
        <div className="manager-head">
          <span className="manager-title">ניהול הרשאות</span>
          <div className="manager-head-actions">
            {onOpenDictionary && (
              <button type="button" className="dc-btn" onClick={onOpenDictionary}>מילון</button>
            )}
            <button type="button" className="back-btn" onClick={onClose}>סגירה</button>
          </div>
        </div>

        <div className="manager-body">
          {error && <div className="dc-error">{error}</div>}
          {!data && !error && <div className="manager-empty">טוען…</div>}

          {data && (
            <>
              <h3 className="manager-section">ניסו להיכנס בשבוע האחרון ({waiting.length})</h3>
              {waiting.length === 0
                ? <div className="manager-empty">אין בשבוע האחרון בקשות כניסה ללא הרשאה.</div>
                : (
                  <table className="manager-table">
                    <thead><tr><th>שם</th><th>מזהה</th><th>ניסיון אחרון</th><th>הענקת הרשאת משתמש</th></tr></thead>
                    <tbody>
                      {waiting.map((p) => (
                        <TriedRow key={p.identifier} person={p} grantable={grantable}
                          busy={busy === p.identifier}
                          onGrant={(scopes) => void change(p.identifier, p.name, scopes, [])} />
                      ))}
                    </tbody>
                  </table>
                )}

              <h3 className="manager-section">בעלי הרשאות ({data.grantees.length})</h3>
              {data.grantees.length === 0
                ? <div className="manager-empty">עדיין לא הוענקו הרשאות.</div>
                : (
                  <table className="manager-table">
                    <thead><tr><th>שם</th><th>מזהה</th><th>הרשאות</th><th /></tr></thead>
                    <tbody>
                      {data.grantees.map((g) => {
                        const removable = g.user.map((u) => u.scope).filter((s) => grantable.includes(s));
                        return (
                          <tr key={g.identifier}>
                            <td>{g.displayName ?? '—'}</td>
                            <td dir="ltr">{g.identifier}</td>
                            <td>
                              {g.admin.map((s) => <span key={s} className="manager-chip admin" title="מנהל">{scopeLabel(s)} · מנהל</span>)}
                              {g.user.map((u) => (
                                <span key={u.scope} className="manager-chip" title={`הוענק ע"י ${u.grantedBy || '—'}`}>
                                  {scopeLabel(u.scope)}
                                  {grantable.includes(u.scope) && (
                                    <button type="button" className="manager-chip-remove"
                                      disabled={busy === g.identifier}
                                      onClick={() => void change(g.identifier, g.displayName, [], [u.scope])}>הסר</button>
                                  )}
                                </span>
                              ))}
                            </td>
                            <td>
                              {removable.length > 0 && (
                                <button type="button" className="dc-btn" disabled={busy === g.identifier}
                                  onClick={() => void change(g.identifier, g.displayName, [], removable)}>הסרת הכל</button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}

              <h3 className="manager-section">הוספה לפי מזהה SSO</h3>
              <AddByIdentifier grantable={grantable} busy={busy !== null}
                onAdd={(id, scopes) => change(id, null, scopes, [])} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function ScopeChecks({ grantable, picked, setPicked }: {
  grantable: string[]; picked: string[]; setPicked: (next: string[]) => void;
}) {
  return (
    <>
      {grantable.map((s) => (
        <label key={s} className="manager-check">
          <input type="checkbox" checked={picked.includes(s)}
            onChange={(e) => setPicked(e.target.checked ? [...picked, s] : picked.filter((x) => x !== s))} />
          {scopeLabel(s)}
        </label>
      ))}
    </>
  );
}

function TriedRow({ person, grantable, busy, onGrant }: {
  person: TriedPerson; grantable: string[]; busy: boolean; onGrant: (scopes: string[]) => void;
}) {
  const [picked, setPicked] = useState<string[]>(grantable);
  const where = Object.keys(person.attempts).map(scopeLabel).join(', ');
  return (
    <tr>
      <td>{person.name ?? '—'}</td>
      <td dir="ltr">{person.identifier}</td>
      <td title={where}>{formatTs(person.lastTs)}</td>
      <td>
        <div className="manager-grant">
          <ScopeChecks grantable={grantable} picked={picked} setPicked={setPicked} />
          <button type="button" className="dc-btn dc-btn-primary" disabled={busy || picked.length === 0}
            onClick={() => onGrant(picked)}>הענקה</button>
        </div>
      </td>
    </tr>
  );
}

/** Grant before the person's first sign-in, by the identifier SSO will send
 * for them — usually their email address. */
function AddByIdentifier({ grantable, busy, onAdd }: {
  grantable: string[]; busy: boolean; onAdd: (identifier: string, scopes: string[]) => Promise<boolean>;
}) {
  const [id, setId] = useState('');
  const [picked, setPicked] = useState<string[]>(grantable);
  const value = id.trim().toLowerCase();
  return (
    <div className="manager-grant">
      <input type="text" className="db-input manager-add-input" dir="ltr" placeholder="מייל או מספר אישי"
        value={id} onChange={(e) => setId(e.target.value)} />
      <ScopeChecks grantable={grantable} picked={picked} setPicked={setPicked} />
      <button type="button" className="dc-btn dc-btn-primary" disabled={busy || !value || picked.length === 0}
        onClick={() => void onAdd(value, picked).then((ok) => { if (ok) setId(''); })}>הוספה</button>
    </div>
  );
}
