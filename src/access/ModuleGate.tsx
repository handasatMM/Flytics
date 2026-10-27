import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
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
  const { loading, trySilentSignIn, ssoConfigured, authenticated, signIn } = useAuth();
  const [result, setResult] = useState<EnterResult | null>(null);
  const [supportLink, setSupportLink] = useState('');

  useEffect(() => {
    if (loading) return;
    // Navigating away to the provider; the return leg logs the entry.
    if (trySilentSignIn()) return;
    let cancelled = false;
    void enterModule(module).then((r) => { if (!cancelled) setResult(r); });
    return () => { cancelled = true; };
    // Deliberately once per mount after auth settles: one entry, one log line.
  }, [loading, module]);

  const denied = result !== null && !result.granted;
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
            <h2 id="module-gate-title" className="module-gate-title">מצטערים, אין לכם הרשאות</h2>
            <p className="module-gate-subtitle">
              לקבלת הרשאות יש ללחוץ על ה
              {supportLink
                ? <a href={supportLink} target="_blank" rel="noreferrer">קישור</a>
                : <span title="כתובת התמיכה לא הוגדרה בעמוד הניהול">קישור</span>}
            </p>
            <div className="module-gate-actions">
              {ssoConfigured && !authenticated && (
                <button type="button" className="dc-btn dc-btn-primary" onClick={() => signIn()}>התחברות</button>
              )}
              <button type="button" className="back-btn" onClick={onBack}>חזרה למסך הבחירה</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
