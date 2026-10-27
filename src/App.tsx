import { useCallback, useEffect, useState } from 'react';
import Landing, { type LandingChoice } from './Landing';
import SatelliteCommsApp from './apps/SatelliteCommsApp';
import { ModuleGate } from './access/ModuleGate';
import SupernovaApp from './supernova/SupernovaApp';
import GroundComApp from './groundcom/GroundComApp';
import FlightDebriefApp from './flightdebrief/FlightDebriefApp';
import { AdminPage } from './admin/AdminPage';
import { SplashScreen } from './components/SplashScreen';
import { fetchSplashEnabled } from './flightdebrief/lib/api';
import { initAnalytics, trackScreen } from './lib/matomoTracker';
import { useAuth } from './lib/auth';

// Hash-based routing (no router dependency needed for 4 screens) — keeps the choice
// refresh-safe and back/forward-button friendly without adding react-router.
const HASH_TO_CHOICE: Record<string, LandingChoice> = {
  '#supernova': 'supernova',
  '#satcom': 'satcom',
  '#groundcom': 'groundcom',
  '#flightdebrief': 'flightdebrief',
};
const CHOICE_TO_HASH: Record<LandingChoice, string> = {
  supernova: '#supernova',
  satcom: '#satcom',
  groundcom: '#groundcom',
  flightdebrief: '#flightdebrief',
};

// Readable names for the analytics report. Without these every screen would be
// filed under the one URL the SPA actually has, and the report would say only
// that the app was opened — not which module anyone used.
const CHOICE_TO_TITLE: Record<LandingChoice, string> = {
  supernova: 'סופרנובה',
  satcom: 'תקשורת לווין',
  groundcom: 'תקשורת קרקעית',
  flightdebrief: 'תחקור טיסה',
};

/**
 * Admin is reachable two ways, and both are supported on purpose:
 *
 *   /admin   — the real path. Needs the host to fall back to index.html for
 *              unknown paths. The dev server does, and so does the production
 *              nginx config (`try_files $uri $uri/ /index.html`).
 *   #admin   — the hash. Works on ANY static host, including ones with no
 *              SPA fallback, where /admin would 404 or serve a directory
 *              listing instead of the app.
 *
 * Carrying both means "I can't reach the admin page" can never come down to
 * how the bundle happens to be served.
 *
 * Neither is a security boundary: there is no auth here, and anyone who knows
 * the URL gets in. Anything sensitive must be gated at the API the panel calls.
 */
const ADMIN_PATH = '/admin';
const ADMIN_HASH = '#admin';

function isAdminRoute(): boolean {
  // Trailing slashes tolerated, so /admin and /admin/ both land.
  const path = window.location.pathname.replace(/\/+$/, '');
  const hash = window.location.hash.replace(/\/+$/, '').toLowerCase();
  return path === ADMIN_PATH || hash === ADMIN_HASH;
}

function readChoiceFromHash(): LandingChoice | null {
  return HASH_TO_CHOICE[window.location.hash] ?? null;
}

/**
 * Splash lifecycle. `checking` holds an opaque cover while the server setting
 * is read, so the landing page can't flash into view a moment before the
 * animation covers it again; the app itself mounts underneath throughout, so
 * the splash costs no startup time.
 */
type SplashPhase = 'checking' | 'playing' | 'done';

/** Per-tab, not per-browser: the splash is a "the app just started" moment, so
 * it should return on a genuinely new session (a new tab, a new day) but not
 * on every reload while someone is working. sessionStorage draws that line
 * exactly, and it never leaves the viewer's own tab. */
const SPLASH_SESSION_KEY = 'flytics.splashPlayed';

/**
 * The reasons to skip the splash that are knowable before asking the server —
 * checked first so the common case (already seen it this session) costs
 * nothing and shows no cover at all.
 */
function shouldConsiderSplash(): boolean {
  // An operator opening /admin directly is going there to change a setting,
  // very possibly this one. Making them sit through the animation first —
  // including when they're turning it off — would be its own small joke.
  if (isAdminRoute()) return false;

  // Honours the same OS-level preference the rest of the app's animation
  // already respects (see the prefers-reduced-motion block in index.css).
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;

  try {
    return sessionStorage.getItem(SPLASH_SESSION_KEY) !== '1';
  } catch {
    // Storage can throw outright (private mode, site data blocked). Treating
    // that as "not played yet" fails toward showing the animation, which is
    // the harmless direction.
    return true;
  }
}

export default function App() {
  const [choice, setChoice] = useState<LandingChoice | null>(() => readChoiceFromHash());
  const [admin, setAdmin] = useState(isAdminRoute);
  const [splash, setSplash] = useState<SplashPhase>(() => (shouldConsiderSplash() ? 'checking' : 'done'));

  // Only reached when nothing local already ruled the splash out. fetchSplashEnabled
  // swallows its own failures and times out, so this always settles.
  useEffect(() => {
    if (splash !== 'checking') return;
    let cancelled = false;
    void fetchSplashEnabled().then((enabled) => {
      if (!cancelled) setSplash(enabled ? 'playing' : 'done');
    });
    return () => { cancelled = true; };
  }, [splash]);

  const finishSplash = useCallback(() => {
    try {
      sessionStorage.setItem(SPLASH_SESSION_KEY, '1');
    } catch {
      // Unwritable storage costs a replay on the next reload, nothing more.
    }
    setSplash('done');
  }, []);

  useEffect(() => {
    const onNavigate = () => {
      setChoice(readChoiceFromHash());
      setAdmin(isAdminRoute());
    };
    window.addEventListener('hashchange', onNavigate);
    // Path changes come through popstate (back/forward), not hashchange.
    window.addEventListener('popstate', onNavigate);
    return () => {
      window.removeEventListener('hashchange', onNavigate);
      window.removeEventListener('popstate', onNavigate);
    };
  }, []);

  // Fire-and-forget: rendering never waits on the analytics settings, and
  // initAnalytics resolves rather than rejects if the backend or Matomo is
  // unreachable.
  useEffect(() => { void initAnalytics(); }, []);

  // One page view per screen. Every screen here is a state change rather than a
  // real navigation, so Matomo would otherwise only ever see the initial load.
  useEffect(() => {
    if (admin) trackScreen('/admin', 'ניהול מערכת');
    else if (choice) trackScreen(CHOICE_TO_HASH[choice], CHOICE_TO_TITLE[choice]);
    else trackScreen('/', 'Flytics');
  }, [choice, admin]);

  const choose = (next: LandingChoice) => {
    window.location.hash = CHOICE_TO_HASH[next];
    setChoice(next);
  };
  const backToLanding = () => {
    window.location.hash = '';
    setChoice(null);
  };
  // pushState rather than assigning location, so leaving admin doesn't reload
  // the whole bundle — and back still returns to /admin.
  const exitAdmin = () => {
    window.history.pushState(null, '', '/');
    setAdmin(false);
    setChoice(readChoiceFromHash());
  };

  // Standing on the landing page arms the next silent sign-in, so entering a
  // module asks the provider again rather than once per tab. It is released
  // HERE specifically because the return leg of an attempt lands straight on
  // the module's own hash and never renders this screen — which is what stops
  // a declined attempt from redirecting in a loop.
  const { resetSilentSignIn } = useAuth();
  const onLanding = !admin && choice === null;
  useEffect(() => { if (onLanding) resetSilentSignIn(); }, [onLanding, resetSilentSignIn]);

  const screen = admin ? <AdminPage onExit={exitAdmin} />
    : choice === 'satcom' ? <ModuleGate key="satcom" module="satcom" onBack={backToLanding}><SatelliteCommsApp onBack={backToLanding} /></ModuleGate>
    : choice === 'supernova' ? <ModuleGate key="supernova" module="supernova" onBack={backToLanding}><SupernovaApp onBack={backToLanding} /></ModuleGate>
    : choice === 'groundcom' ? <ModuleGate key="groundcom" module="groundcom" onBack={backToLanding}><GroundComApp onBack={backToLanding} /></ModuleGate>
    : choice === 'flightdebrief' ? <ModuleGate key="flightdebrief" module="flightdebrief" onBack={backToLanding}><FlightDebriefApp onBack={backToLanding} /></ModuleGate>
    : <Landing onChoose={choose} />;

  // The splash overlays the real screen rather than replacing it, so the app
  // mounts and settles behind the animation instead of only starting once it
  // has finished. Both overlay states paint the same ground, so swapping the
  // cover for the video is invisible.
  return (
    <>
      {screen}
      {splash === 'checking' && <div className="splash-hold" aria-hidden="true" />}
      {splash === 'playing' && <SplashScreen onDone={finishSplash} />}
    </>
  );
}
