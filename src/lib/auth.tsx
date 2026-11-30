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
 * Every module is locked by default: entering one needs a scope granted to
 * the signed-in person (see access_store.py). Scopes are `satcom`,
 * `supernova`, `groundcom` and `flightdebrief:<platform>`.
 */

export type Role = 'owner' | 'administrator' | 'user' | 'none';
export type ModuleId = 'satcom' | 'supernova' | 'groundcom' | 'flightdebrief';

export function moduleOfScope(scope: string): string {
  return scope.split(':')[0];
}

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
  /** At least one username/password account exists, so the sign-in pane offers the form. */
  passwordLogin: boolean;
  /** The current session is a username/password account, not SSO. */
  localAccount: boolean;
  /** FLYTICS_DEV_OPEN on the server: everything open, for a laptop without SSO. */
  devOpen: boolean;
  /** Scopes this person administers / may use (admin implies use). */
  adminScopes: string[];
  userScopes: string[];
  allScopes: string[];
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
  role: 'none',
  identifier: null,
  name: null,
  identityClaim: null,
  canAdminister: false,
  passwordLogin: false,
  localAccount: false,
  devOpen: false,
  adminScopes: [],
  userScopes: [],
  allScopes: [],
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
  /** Signs in with a username/password account; resolves to an error message, or null on success. */
  passwordSignIn: (username: string, password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  /**
   * Identify the visitor without asking them anything.
   *
   * Redirects to the provider with `prompt=none`, which answers with a code
   * if it already knows who this is — an existing provider session, or a
   * smart card it can read — and with `login_required` if it does not. Either
   * way the browser comes straight back; the only visible difference is
   * whether the person is named afterwards.
   *
   * Call it when entering somewhere that behaves differently for a known
   * person. Does nothing when SSO is not configured, when someone is already
   * signed in, or when an attempt is already outstanding for this visit.
   */
  /** Returns true when it navigated away (the page is about to reload). */
  trySilentSignIn: () => boolean;
  /**
   * Arms the next `trySilentSignIn`.
   *
   * The attempt is guarded because it RELOADS THE PAGE back into the place it
   * was called from: without a guard, a provider that declines would redirect,
   * return, be asked again, and redirect again, forever. The guard therefore
   * cannot simply be dropped to re-authenticate more often — it has to be
   * released somewhere the post-redirect landing never passes through, which
   * is the landing page. Each genuine entry into a module then gets exactly
   * one attempt, and the return leg of that attempt gets none.
   */
  resetSilentSignIn: () => void;
  /**
   * After a declined silent attempt: the full, interactive SSO sign-in — the
   * card — but only on a browser that has signed in with SSO before, and only
   * once per module entry (released with the silent guard, on the landing
   * page). Returns true when it navigated away.
   *
   * The silent attempt can only reuse a sign-in the provider still has open;
   * it cannot ask for the card. Without this step, a card user whose provider
   * session lapsed would be shown the password form, which is not theirs.
   */
  tryCardSignIn: () => boolean;
  /** This browser has completed an SSO sign-in before. */
  knownSsoBrowser: boolean;
};

/** Where a sign-in that leaves the app should come back to. The provider
 * returns to whatever single address it was registered with — often the app
 * root — so the module the person was opening (the #hash) would otherwise be
 * lost, and they would land on the selection screen instead. */
const RETURN_KEY = 'flytics.signInReturn';
const CARD_TRIED_KEY = 'flytics.cardSignInTried';
const SSO_BROWSER_KEY = 'flytics.ssoBrowser';

function rememberReturn(target: string): void {
  try { window.sessionStorage.setItem(RETURN_KEY, target); } catch { /* best effort */ }
}

/**
 * Runs once, when this module is first imported — before anything renders —
 * so the app's first render already sees the module the person was entering.
 * Only acts on a return from the provider (a code or an error in the URL);
 * keeps those parameters, which the provider effect below still needs.
 */
(function restoreReturnTarget() {
  try {
    const here = new URLSearchParams(window.location.search);
    if (!here.has('code') && !here.has('error')) return;
    const target = window.sessionStorage.getItem(RETURN_KEY);
    window.sessionStorage.removeItem(RETURN_KEY);
    if (!target) return;
    const url = new URL(target, window.location.origin);
    if (url.origin !== window.location.origin) return;
    for (const k of ['code', 'state', 'error', 'error_description', 'session_state', 'iss']) {
      const v = here.get(k);
      if (v !== null) url.searchParams.set(k, v);
    }
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  } catch { /* storage blocked: the person simply lands on the selection screen */ }
})();

function flag(storage: 'local' | 'session', key: string): boolean {
  try {
    return (storage === 'local' ? window.localStorage : window.sessionStorage).getItem(key) === '1';
  } catch {
    return storage === 'session'; // a blocked session flag counts as "already tried": never loop
  }
}

function setFlag(storage: 'local' | 'session', key: string): void {
  try { (storage === 'local' ? window.localStorage : window.sessionStorage).setItem(key, '1'); } catch { /* best effort */ }
}

function clearFlag(storage: 'local' | 'session', key: string): void {
  try { (storage === 'local' ? window.localStorage : window.sessionStorage).removeItem(key); } catch { /* best effort */ }
}

/** Marks an outstanding silent attempt. Survives the full-page redirect the
 * attempt itself causes, which a React ref would not, and is deliberately NOT
 * localStorage: a new tab tomorrow should try again. Cleared on the landing
 * page, so re-entering a module asks the provider again. */
const SILENT_TRIED_KEY = 'flytics.silentSignInTried';

function silentAlreadyTried(): boolean {
  try {
    return window.sessionStorage.getItem(SILENT_TRIED_KEY) === '1';
  } catch {
    // Private windows and blocked site-data throw rather than return null.
    // Treating that as "already tried" is the safe way round: it forgoes the
    // convenience instead of risking a redirect every single mount.
    return true;
  }
}

function markSilentTried(): void {
  try { window.sessionStorage.setItem(SILENT_TRIED_KEY, '1'); } catch { /* see above */ }
}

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
      if (res.ok) {
        const next = (await res.json()) as AuthState;
        // Remembered so a later lapsed provider session goes back to the card
        // instead of the password form (see tryCardSignIn).
        // The LAST kind of sign-in wins, so on a computer shared by a card
        // user and a password user, each lands on their own way in most days.
        if (next.authenticated && !next.devOpen) {
          if (next.localAccount) clearFlag('local', SSO_BROWSER_KEY);
          else setFlag('local', SSO_BROWSER_KEY);
        }
        setState(next);
      } else setState(ANONYMOUS);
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

    // The provider can also answer a PAGE-delivered attempt with an error
    // rather than a code — a declined silent sign-in arrives exactly this way
    // when the registered redirect target is the application root. It is not
    // worth reporting: it means nobody was signed in, which is what the app
    // already assumed. Strip it so a refresh does not re-read a spent answer.
    const idpError = params.get('error');
    if (!code && idpError) {
      markSilentTried();
      params.delete('error'); params.delete('error_description');
      params.delete('state'); params.delete('session_state'); params.delete('iss');
      const rest = params.toString();
      window.history.replaceState(
        {}, '',
        window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash,
      );
      void refresh();
      return;
    }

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

  const resetSilentSignIn = useCallback(() => {
    try {
      window.sessionStorage.removeItem(SILENT_TRIED_KEY);
      window.sessionStorage.removeItem(CARD_TRIED_KEY);
    } catch { /* see silentAlreadyTried */ }
  }, []);

  const trySilentSignIn = useCallback(() => {
    if (!state.ssoConfigured || state.authenticated || silentAlreadyTried()) return false;
    markSilentTried();
    const next = window.location.pathname + window.location.search + window.location.hash;
    rememberReturn(next);
    // A full navigation for the same reason signIn uses one: the provider
    // answers with redirects and sets cookies on its own domain, and neither
    // survives an XHR. With prompt=none this is invisible when it works —
    // two redirects and back to the same place, already identified.
    window.location.href =
      `/api/flightdebrief/auth/login?prompt=none&next=${encodeURIComponent(next)}`;
    return true;
  }, [state.ssoConfigured, state.authenticated]);

  const signIn = useCallback((returnTo?: string) => {
    const next = returnTo ?? window.location.pathname + window.location.search + window.location.hash;
    rememberReturn(next);
    // A full navigation, not fetch: the IdP answers with redirects and sets
    // cookies on its own domain, neither of which survives an XHR.
    window.location.href =
      `/api/flightdebrief/auth/login?next=${encodeURIComponent(next)}`;
  }, []);

  const knownSsoBrowser = flag('local', SSO_BROWSER_KEY);

  const tryCardSignIn = useCallback(() => {
    if (!state.ssoConfigured || state.authenticated || !flag('local', SSO_BROWSER_KEY)) return false;
    if (flag('session', CARD_TRIED_KEY)) return false;
    setFlag('session', CARD_TRIED_KEY);
    signIn();
    return true;
  }, [state.ssoConfigured, state.authenticated, signIn]);

  const passwordSignIn = useCallback(async (username: string, password: string) => {
    try {
      const res = await fetch('/api/flightdebrief/auth/password-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username, password }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        return (body?.error?.message as string | undefined) ?? `ההתחברות נכשלה (${res.status}).`;
      }
      await refresh();
      return null;
    } catch {
      return 'ההתחברות נכשלה: לא ניתן לפנות לשרת.';
    }
  }, [refresh]);

  const signOut = useCallback(async () => {
    try {
      await fetch('/api/flightdebrief/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } finally {
      await refresh();
    }
  }, [refresh]);

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state, loading, exchangeError, refresh, signIn, passwordSignIn, signOut,
      trySilentSignIn, resetSilentSignIn, tryCardSignIn, knownSsoBrowser,
    }),
    [state, loading, exchangeError, refresh, signIn, passwordSignIn, signOut,
      trySilentSignIn, resetSilentSignIn, tryCardSignIn, knownSsoBrowser],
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

/** The scopes of `module` this person administers — non-empty means the
 * "מנהל" button shows in that module. */
export function useAdminScopes(module: ModuleId): string[] {
  const { adminScopes } = useAuth();
  return useMemo(() => adminScopes.filter((s) => moduleOfScope(s) === module), [adminScopes, module]);
}

/** Flight Debrief platforms this person may pick. */
export function useUsablePlatforms(): string[] {
  const { userScopes } = useAuth();
  return useMemo(
    () => userScopes.filter((s) => s.startsWith('flightdebrief:')).map((s) => s.slice('flightdebrief:'.length)),
    [userScopes],
  );
}
