import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

/**
 * Who is signed in, and what they are allowed to do.
 *
 * One hook, matching the backend's one `require_role` dependency, so when the
 * mechanism changes only these two places do — not every call site.
 *
 * **This is not security.** Everything here runs in the user's browser and can
 * be edited by anyone who opens the dev tools. Its job is to stop showing
 * people buttons that would fail, which is courtesy. The access decision is
 * made in `backend/flightdebrief/app/lib/auth.py`, on every request, and
 * nothing the frontend believes can loosen it.
 *
 * The app is deliberately usable without signing in: anonymous visitors get
 * the `user` role and the full read-only product, exactly as before SSO
 * existed. Signing in is how someone proves they may *change* things.
 */

export type Role = 'owner' | 'administrator' | 'user';

export type AuthState = {
  /** False when the deployment has no OIDC configured at all. */
  ssoConfigured: boolean;
  /** False when FLYTICS_SESSION_SECRET is unset — sessions then die on every
   *  pod restart, which presents as random logouts. Surfaced so the admin
   *  screen can say so rather than leaving it to be discovered. */
  sessionSecretConfigured: boolean;
  authenticated: boolean;
  role: Role;
  /** Whatever claim names this person at this identity provider — an email, a
   *  UPN, an employee number, a certificate subject. Where sign-in is by smart
   *  card there is often no email claim at all, so nothing here assumes one. */
  identifier: string | null;
  name: string | null;
  /** The claim the server was told to key on, or null when it is auto-detecting. */
  identityClaim: string | null;
  canAdminister: boolean;
  /** Platforms whose dictionaries this person may edit. Empty for anonymous
   *  and for a plain user; all of them for an owner. */
  platforms: string[];
  allPlatforms: string[];
  seededOwnerCount: number;
};

const ANONYMOUS: AuthState = {
  ssoConfigured: false,
  sessionSecretConfigured: false,
  authenticated: false,
  role: 'user',
  identifier: null,
  name: null,
  identityClaim: null,
  canAdminister: false,
  platforms: [],
  allPlatforms: [],
  seededOwnerCount: 0,
};

type AuthContextValue = AuthState & {
  loading: boolean;
  /** Why a sign-in that came back through the page failed, or null. */
  exchangeError: string | null;
  refresh: () => Promise<void>;
  signIn: (returnTo?: string) => void;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(ANONYMOUS);
  const [loading, setLoading] = useState(true);
  /** Set when a page-delivered sign-in failed. Surfaced rather than swallowed:
   * the alternative is a landing page that looks exactly like a logged-out
   * one, with no clue why. */
  const [exchangeError, setExchangeError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/flightdebrief/auth/status', { credentials: 'same-origin' });
      if (res.ok) setState((await res.json()) as AuthState);
      else setState(ANONYMOUS);
    } catch {
      // A backend that cannot be reached must not block the app: the product
      // works anonymously, so failing closed here would turn a blip into an
      // outage for people who were never going to sign in.
      setState(ANONYMOUS);
    } finally {
      setLoading(false);
    }
  }, []);

  /** Completes a sign-in whose code was delivered to the page instead of to
   * the callback endpoint.
   *
   * Some identity providers are provisioned with only the application's root
   * URL as a permitted redirect target, so the browser comes back here with
   * `?code=...&state=...` on whatever page it landed on. Without this the code
   * simply sits in the address bar, unused, and the sign-in silently does
   * nothing - which looks exactly like a redirect loop.
   *
   * The code goes straight to the server, which does every check it does for
   * the direct callback. The URL is then cleaned with replaceState: the code
   * is single-use and short-lived, but leaving it in the address bar and the
   * back-history is untidy at best.
   */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    if (!code || !state) { void refresh(); return; }

    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/flightdebrief/auth/exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ code, state }),
        });
        if (!cancelled && !res.ok) {
          const body = await res.json().catch(() => ({}));
          setExchangeError(body?.error?.message ?? `ההתחברות נכשלה (${res.status}).`);
        }
      } catch {
        if (!cancelled) setExchangeError('ההתחברות נכשלה: לא ניתן לפנות לשרת.');
      } finally {
        if (!cancelled) {
          // Strip the code/state whether or not it worked - a failed code is
          // spent, and retrying the page would only produce a second,
          // confusing failure.
          params.delete('code'); params.delete('state');
          params.delete('session_state'); params.delete('iss');
          const q = params.toString();
          window.history.replaceState(
            {}, '',
            window.location.pathname + (q ? `?${q}` : '') + window.location.hash,
          );
          await refresh();
        }
      }
    })();
    return () => { cancelled = true; };
  }, [refresh]);

  const signIn = useCallback((returnTo?: string) => {
    const next = returnTo ?? window.location.pathname + window.location.search + window.location.hash;
    // A full navigation, not fetch: the IdP answers with redirects and sets
    // cookies on its own domain, neither of which survives an XHR.
    window.location.href =
      `/api/flightdebrief/auth/login?next=${encodeURIComponent(next)}`;
  }, []);

  const signOut = useCallback(async () => {
    try {
      await fetch('/api/flightdebrief/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } finally {
      await refresh();
    }
  }, [refresh]);

  const value = useMemo<AuthContextValue>(
    () => ({ ...state, loading, exchangeError, refresh, signIn, signOut }),
    [state, loading, exchangeError, refresh, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Convenience for the common question. Mirrors the backend's require_owner. */
export function useCanAdminister(): boolean {
  return useAuth().canAdminister;
}

/** Whether to offer the dictionaries at all.
 *
 * Someone with no platforms has nothing to open, so the settings button is
 * hidden rather than shown-and-refused: a door into a room you may not enter
 * is worse than no door. */
export function useCanOpenDictionaries(): boolean {
  return useAuth().platforms.length > 0;
}
