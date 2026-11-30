import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useAuth, type ModuleId } from '../lib/auth';
import { fetchSupportLink } from '../flightdebrief/lib/api';
import { enterModule, type EnterResult } from './api';

type Props = {
  module: ModuleId;
  onBack: () => void;
  children: ReactNode;
};

/**
 * Locked by default. Every entry into a module asks the identity provider who
 * this is (silently, when it can) and then asks the server whether they may
 * enter — which also writes the attempt, granted or not, to the entry log.
 *
 * Until the answer is "granted" the module renders dimmed and inert behind a
 * lock banner. This is courtesy; the real enforcement is server-side on every
 * data call (app/lib/auth.py). The map modules read files in the browser and
 * have no data call to refuse, so for them this gate is the boundary.
 */
export function ModuleGate({ module, onBack, children }: Props) {
  const {
    loading, trySilentSignIn, tryCardSignIn, knownSsoBrowser, ssoConfigured, authenticated,
    identifier, localAccount, passwordLogin, signIn, signOut,
  } = useAuth();
  const [result, setResult] = useState<EnterResult | null>(null);
  const [supportLink, setSupportLink] = useState('');
  // Which way in the lock offers someone who is not signed in. A browser that
  // signed in with a card before starts on the card; any other on the form.
  const [way, setWay] = useState<'password' | 'card'>(knownSsoBrowser ? 'card' : 'password');

  useEffect(() => {
    if (loading) return;
    // 1. Silently, on every entry: reuses a sign-in the provider has open.
    //    Navigating away; the return leg logs the entry.
    if (trySilentSignIn()) return;
    let cancelled = false;
    setResult(null);
    void enterModule(module).then((r) => {
      if (cancelled) return;
      // 2. Nobody signed in, on a browser that has used the card before: the
      //    provider session lapsed, so go to the card sign-in — without
      //    showing anything. Once per entry, so it can never loop.
      if (r.reason === 'not-signed-in' && tryCardSignIn()) return;
      setResult(r);
    });
    return () => { cancelled = true; };
    // Once per mount after auth settles — one entry, one log line — and once
    // more when someone signs in or out right here on the lock.
  }, [loading, module, identifier]);

  const denied = result !== null && !result.granted;
  // 3. Still nobody: the username and password form (or, for a card user
  //    whose card sign-in did not go through, the card again).
  const askSignIn = denied && !authenticated && (passwordLogin || ssoConfigured);
  useEffect(() => {
    if (denied) void fetchSupportLink().then(setSupportLink);
  }, [denied]);

  // React 18 has no `inert` prop; set the attribute directly so nothing behind
  // the lock can be focused or clicked.
  // One tree whether locked or not, so the module mounts once and is simply
  // released when access is confirmed.
  const granted = !!result?.granted;
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    if (granted) el.removeAttribute('inert'); else el.setAttribute('inert', '');
  }, [granted]);

  return (
    <div className={`module-gate ${granted ? 'open' : ''}`}>
      <div className="module-gate-content" ref={contentRef} aria-hidden={!granted}>{children}</div>
      {denied && (
        <div className="module-gate-overlay" dir="rtl" role="alertdialog" aria-labelledby="module-gate-title">
          <div className="module-gate-card">
            <svg className="module-gate-lock" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="4" y="10.5" width="16" height="10.5" rx="2.2" />
              <path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" />
              <circle cx="12" cy="15.5" r="1.4" />
            </svg>
            {askSignIn && passwordLogin && way === 'password' ? (
              <>
                <h2 id="module-gate-title" className="module-gate-title">התחברות</h2>
                <p className="module-gate-subtitle">הזינו את שם המשתמש והסיסמה שקיבלתם</p>
                <PasswordForm onBack={onBack} />
                {ssoConfigured && (
                  <button type="button" className="module-gate-switch" onClick={() => signIn()}>
                    נכנסים עם חוגר? כניסה עם חוגר
                  </button>
                )}
              </>
            ) : askSignIn ? (
              <>
                <h2 id="module-gate-title" className="module-gate-title">התחברות</h2>
                <p className="module-gate-subtitle">לא הצלחנו לזהות אתכם אוטומטית.</p>
                <div className="module-gate-actions">
                  <button type="button" className="dc-btn dc-btn-primary" onClick={() => signIn()}>כניסה עם חוגר</button>
                  <button type="button" className="back-btn" onClick={onBack}>חזרה למסך הבחירה</button>
                </div>
                {passwordLogin && (
                  <button type="button" className="module-gate-switch" onClick={() => setWay('password')}>
                    כניסה עם שם משתמש וסיסמה
                  </button>
                )}
              </>
            ) : (
              <>
                <h2 id="module-gate-title" className="module-gate-title">מצטערים, אין לכם הרשאות</h2>
                <p className="module-gate-subtitle">
                  לקבלת הרשאות יש ללחוץ על ה
                  {supportLink
                    ? <a href={supportLink} target="_blank" rel="noreferrer">קישור</a>
                    : <span title="כתובת התמיכה לא הוגדרה בעמוד הניהול">קישור</span>}
                </p>
                <div className="module-gate-actions">
                  {/* Signed in with a password but without rights here: the
                      way to switch to another account. */}
                  {authenticated && localAccount && (
                    <button type="button" className="dc-btn" onClick={() => void signOut()}>התנתקות</button>
                  )}
                  <button type="button" className="back-btn" onClick={onBack}>חזרה למסך הבחירה</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** The username is remembered in this browser; the password never is. */
const LAST_USERNAME_KEY = 'flytics.lastUsername';

function readLastUsername(): string {
  try { return window.localStorage.getItem(LAST_USERNAME_KEY) ?? ''; } catch { return ''; }
}

/** Username + password, for the accounts an owner created by hand. */
function PasswordForm({ onBack }: { onBack: () => void }) {
  const { passwordSignIn } = useAuth();
  const [username, setUsername] = useState(readLastUsername);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    const failure = await passwordSignIn(username.trim(), password);
    setBusy(false);
    if (failure) { setError(failure); setPassword(''); return; }
    try { window.localStorage.setItem(LAST_USERNAME_KEY, username.trim()); } catch { /* not worth failing over */ }
  };

  return (
    <div className="signin-pane">
      <form className="signin-form" onSubmit={(e) => void submit(e)}>
        <input className="db-input" dir="ltr" placeholder="שם משתמש" autoComplete="username"
          value={username} onChange={(e) => setUsername(e.target.value)} autoFocus={!username} />
        <input className="db-input" dir="ltr" type="password" placeholder="סיסמה" autoComplete="current-password"
          value={password} onChange={(e) => setPassword(e.target.value)} autoFocus={!!username} />
        {error && <div className="dc-error">{error}</div>}
        <div className="module-gate-actions">
          <button type="submit" className="dc-btn dc-btn-primary" disabled={busy || !username.trim() || !password}>
            {busy ? 'מתחבר…' : 'כניסה'}
          </button>
          <button type="button" className="back-btn" onClick={onBack}>חזרה למסך הבחירה</button>
        </div>
      </form>
    </div>
  );
}
