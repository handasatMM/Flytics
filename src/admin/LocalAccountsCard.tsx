import { useEffect, useState } from 'react';
import {
  createLocalAccount, deleteLocalAccount, fetchLocalAccounts, formatTs, resetLocalPassword,
  type LocalAccounts,
} from '../access/api';

/**
 * Username + password accounts, for people SSO does not identify. Owner only:
 * the owner sets the password and resets it; the person cannot change it.
 *
 * Creating an account grants nothing — the person then appears in "ניהול
 * הרשאות" like anyone else and gets rights there. They can be user or admin,
 * never owner.
 */
export function LocalAccountsCard() {
  const [data, setData] = useState<LocalAccounts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  useEffect(() => {
    fetchLocalAccounts().then(setData).catch((e) => setError(String(e?.message ?? e)));
  }, []);

  const run = async (action: () => Promise<LocalAccounts>, done: string) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      setData(await action());
      setNotice(done);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    const u = username.trim().toLowerCase();
    if (await run(() => createLocalAccount(u, password),
      `החשבון ${u} נוצר. כעת יש לתת לו הרשאות בלשונית "ניהול הרשאות".`)) {
      setUsername(''); setPassword('');
    }
  };

  const reset = async (u: string) => {
    if (await run(() => resetLocalPassword(u, resetPassword), `הסיסמה של ${u} עודכנה. החיבורים הקיימים שלו נותקו.`)) {
      setResetFor(null); setResetPassword('');
    }
  };

  const remove = async (u: string) => {
    if (!window.confirm(`למחוק את החשבון ${u}? ההרשאות שלו יימחקו איתו.`)) return;
    await run(() => deleteLocalAccount(u), `החשבון ${u} נמחק.`);
  };

  const min = data?.minPassword ?? 8;

  return (
    <div className="db-card">
      {error && <div className="dc-error">{error}</div>}
      {notice && <div className="db-hint">{notice}</div>}

      <div className="dc-actions">
        <input type="text" className="db-input" dir="ltr" placeholder="שם משתמש" autoComplete="off"
          value={username} onChange={(e) => setUsername(e.target.value)} />
        <input type="password" className="db-input" dir="ltr" placeholder={`סיסמה (לפחות ${min} תווים)`}
          autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button type="button" className="dc-btn dc-btn-primary"
          disabled={busy || !username.trim() || password.length < min} onClick={() => void create()}>
          יצירת חשבון
        </button>
      </div>
      <p className="db-hint">
        שם משתמש באנגלית: אותיות, ספרות, נקודה, מקף או קו תחתון. השם יישמר בדפדפן של המשתמש; הסיסמה לעולם לא.
      </p>

      {data && (data.accounts.length === 0
        ? <div className="db-hint">אין עדיין חשבונות.</div>
        : (
          <table className="manager-table">
            <thead><tr><th>שם משתמש</th><th>נוצר</th><th>נוצר ע"י</th><th>סיסמה עודכנה</th><th /></tr></thead>
            <tbody>
              {data.accounts.map((a) => (
                <tr key={a.username}>
                  <td dir="ltr">{a.username}</td>
                  <td>{a.createdAt ? formatTs(a.createdAt) : '—'}</td>
                  <td dir="ltr">{a.createdBy ?? '—'}</td>
                  <td>{a.passwordSetAt ? formatTs(a.passwordSetAt) : '—'}</td>
                  <td>
                    {resetFor === a.username ? (
                      <div className="manager-grant">
                        <input type="password" className="db-input" dir="ltr" placeholder="סיסמה חדשה"
                          autoComplete="new-password" value={resetPassword}
                          onChange={(e) => setResetPassword(e.target.value)} />
                        <button type="button" className="dc-btn dc-btn-primary"
                          disabled={busy || resetPassword.length < min} onClick={() => void reset(a.username)}>שמירה</button>
                        <button type="button" className="dc-btn" onClick={() => { setResetFor(null); setResetPassword(''); }}>ביטול</button>
                      </div>
                    ) : (
                      <div className="manager-grant">
                        <button type="button" className="dc-btn" disabled={busy}
                          onClick={() => { setResetFor(a.username); setResetPassword(''); }}>איפוס סיסמה</button>
                        <button type="button" className="dc-btn" disabled={busy}
                          onClick={() => void remove(a.username)}>מחיקה</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
    </div>
  );
}
