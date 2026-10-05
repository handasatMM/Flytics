import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../lib/auth';

/**
 * Who may administer the app. Owner-only, and enforced on the server — this
 * screen only ever shows what the backend already agreed to show.
 *
 * Access is granted to an **identifier**, not an email address. Where sign-in
 * is by smart card the identity provider often issues no email claim at all,
 * and people arrive as a UPN, an employee number or a certificate subject — so
 * the primary way to grant access here is to pick someone who has already
 * signed in, rather than to type an identifier nobody can read off a badge.
 * The free-text box stays, for granting access before someone's first sign-in.
 *
 * Two roles are grantable. `user` is not: it is simply what everyone is by
 * default, including people who never sign in, so "granting" it would mean
 * storing a row that does nothing.
 */

type Grant = {
  identifier: string;
  displayName: string | null;
  role: 'owner' | 'administrator';
  /** Which platforms' dictionaries this person may edit. Always all four for
   *  an owner — their scope is implicit and not stored. */
  platforms: string[];
  seeded: boolean;
  grantedAt: number | null;
};

const PLATFORM_LABELS: Record<string, string> = {
  fixedWing: 'כוכב', rotary: 'שובל', jet: 'זיק', sahron: 'סהרון',
};

type Seen = {
  identifier: string;
  displayName: string | null;
  lastSeen: number;
  claims: Record<string, string | number | boolean>;
};

const ROLE_LABEL: Record<string, string> = {
  owner: 'בעלים — גישה מלאה',
  administrator: 'מנהל — גישה למודול ייעודי',
};

export function AccessCard() {
  const { identifier: myId, sessionSecretConfigured, identityClaim, allPlatforms } = useAuth();
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [seen, setSeen] = useState<Seen[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState('');
  const [role, setRole] = useState<'owner' | 'administrator'>('administrator');
  const [scope, setScope] = useState<string[]>([]);
  const [showClaims, setShowClaims] = useState<string | null>(null);

  const apply = useCallback((body: { grants?: Grant[]; seen?: Seen[] }) => {
    if (body.grants) setGrants(body.grants);
    if (body.seen) setSeen(body.seen);
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/flightdebrief/auth/grants', { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`(${res.status}) לא ניתן לטעון את רשימת ההרשאות.`);
      apply(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [apply]);

  useEffect(() => { void load(); }, [load]);

  const mutate = useCallback(async (fn: () => Promise<Response>) => {
    setBusy(true); setError(null);
    try {
      const res = await fn();
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error?.message ?? `הפעולה נכשלה (${res.status}).`);
      apply(body);
      setManual('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [apply]);

  const grant = (
    id: string, as: 'owner' | 'administrator',
    displayName?: string | null, platforms?: string[],
  ) => mutate(() => fetch('/api/flightdebrief/auth/grants', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({
      identifier: id, role: as, displayName: displayName ?? null,
      // An owner's scope is every platform and is not stored, so sending one
      // would be inventing a second source of truth.
      platforms: as === 'owner' ? [] : (platforms ?? []),
    }),
  }));

  const toggle = (p: string) =>
    setScope((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));

  /** The platform tick-boxes, shared by the pick list and the manual row. */
  const PlatformPicker = ({ value, onToggle }: { value: string[]; onToggle: (p: string) => void }) => (
    <div className="platform-picker">
      {allPlatforms.map((p) => (
        <label key={p} className={`platform-chip ${value.includes(p) ? 'on' : ''}`}>
          <input type="checkbox" checked={value.includes(p)} onChange={() => onToggle(p)} />
          {PLATFORM_LABELS[p] ?? p}
        </label>
      ))}
    </div>
  );

  const revoke = (id: string) => mutate(() => fetch(
    `/api/flightdebrief/auth/grants/${encodeURIComponent(id)}`,
    { method: 'DELETE', credentials: 'same-origin' },
  ));

  return (
    <div className="db-card">
      {!sessionSecretConfigured && (
        <div className="dc-error">
          לא הוגדר <span dir="ltr">FLYTICS_SESSION_SECRET</span>. ההתחברות תעבוד, אך כל
          הפעלה מחדש של השרת תנתק את כולם — ובפריסה עם יותר מ‑pod אחד, המשתמשים ינותקו
          באקראי. יש להגדיר את המשתנה בסוד של OpenShift.
        </div>
      )}

      <p className="db-hint" style={{ marginTop: 0 }}>
        הגישה נקבעת לפי המזהה שמחזירה מערכת הזיהוי
        {identityClaim
          ? <> (<span dir="ltr">{identityClaim}</span>)</>
          : <> (נבחר אוטומטית מתוך ה־claims)</>}.
        מי שאינו ברשימה — ומי שלא התחבר כלל — יכול להשתמש באפליקציה כרגיל, אך לא לשנות דבר.
      </p>

      {error && <div className="dc-error">{error}</div>}

      <table className="debrief-results-table" style={{ marginBottom: '0.75rem' }}>
        <thead>
          <tr><th>מזהה</th><th>תפקיד</th><th /></tr>
        </thead>
        <tbody>
          {(grants ?? []).map((g) => (
            <tr key={g.identifier}>
              <td style={{ textAlign: 'right' }}>
                {g.displayName && <div>{g.displayName}</div>}
                <div dir="ltr" className="db-hint">{g.identifier}</div>
                {g.identifier === (myId ?? '') && <span className="db-hint"> · זה אתה</span>}
              </td>
              <td>
                {ROLE_LABEL[g.role] ?? g.role}
                {g.role === 'administrator' && (
                  <div className="db-hint">
                    {g.platforms.length
                      ? `מילונים: ${g.platforms.map((p) => PLATFORM_LABELS[p] ?? p).join(', ')}`
                      : 'ללא גישה למילונים'}
                  </div>
                )}
              </td>
              <td>
                {g.seeded ? (
                  // Seeded owners come from the deployment's own environment.
                  // Showing a delete button that cannot work would be a lie;
                  // saying where they come from tells an operator where to go.
                  <span className="db-hint">קבוע בהגדרות הפריסה</span>
                ) : (
                  <button type="button" className="dc-btn" disabled={busy} onClick={() => revoke(g.identifier)}>
                    הסר
                  </button>
                )}
              </td>
            </tr>
          ))}
          {grants !== null && grants.length === 0 && (
            <tr><td colSpan={3} className="debrief-results-empty">אין הרשאות מוגדרות</td></tr>
          )}
        </tbody>
      </table>

      {seen.length > 0 && (
        <>
          <div className="db-label" style={{ marginBottom: '0.35rem' }}>
            התחברו למערכת ואין להם הרשאה
            <span className="db-hint"> · בחירה מכאן עדיפה על הקלדה ידנית של מזהה</span>
          </div>
          <table className="debrief-results-table" style={{ marginBottom: '0.75rem' }}>
            <tbody>
              {seen.map((s) => (
                <tr key={s.identifier}>
                  <td style={{ textAlign: 'right' }}>
                    {s.displayName && <div>{s.displayName}</div>}
                    <div dir="ltr" className="db-hint">{s.identifier}</div>
                    {showClaims === s.identifier && (
                      <pre dir="ltr" className="db-hint" style={{ whiteSpace: 'pre-wrap', margin: '0.35rem 0 0' }}>
                        {JSON.stringify(s.claims, null, 2)}
                      </pre>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="dc-btn"
                      onClick={() => setShowClaims(showClaims === s.identifier ? null : s.identifier)}
                    >
                      {showClaims === s.identifier ? 'הסתר נתונים' : 'הצג נתונים'}
                    </button>
                  </td>
                  <td>
                    <button type="button" className="dc-btn"
                            disabled={busy || scope.length === 0}
                            title={scope.length === 0 ? 'יש לבחור לפחות פלטפורמה אחת' : undefined}
                            onClick={() => grant(s.identifier, 'administrator', s.displayName, scope)}>
                      הפוך למנהל
                    </button>
                    <button type="button" className="dc-btn" disabled={busy}
                            onClick={() => grant(s.identifier, 'owner', s.displayName)}>
                      הפוך לבעלים
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <div className="db-label" style={{ marginBottom: '0.35rem' }}>
        פלטפורמות למנהל
        <span className="db-hint"> · אילו מילונים מנהל יוכל לערוך. לא רלוונטי לבעלים — לבעלים יש הכול.</span>
      </div>
      <PlatformPicker value={scope} onToggle={toggle} />

      <div className="db-label" style={{ marginBottom: '0.35rem', marginTop: '0.75rem' }}>
        הוספה ידנית
        <span className="db-hint"> · למי שטרם התחבר. יש להזין את המזהה בדיוק כפי שמערכת הזיהוי מחזירה אותו.</span>
      </div>
      <div className="dc-actions">
        <input
          type="text"
          className="db-input"
          dir="ltr"
          placeholder="user@corp.local / employee-id / CN=..."
          value={manual}
          disabled={busy}
          onChange={(e) => setManual(e.target.value)}
        />
        <select className="db-input" value={role} disabled={busy}
                onChange={(e) => setRole(e.target.value as 'owner' | 'administrator')}>
          <option value="administrator">מנהל</option>
          <option value="owner">בעלים</option>
        </select>
        <button type="button" className="dc-btn dc-btn-primary"
                disabled={busy || !manual.trim() || (role === 'administrator' && scope.length === 0)}
                onClick={() => grant(manual.trim(), role, null, scope)}>
          {busy ? 'שומר…' : 'הוסף'}
        </button>
      </div>
    </div>
  );
}
