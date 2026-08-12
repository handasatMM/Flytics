import { useEffect, useState } from 'react';
import Landing, { type LandingChoice } from './Landing';
import SatelliteCommsApp from './apps/SatelliteCommsApp';
import SupernovaApp from './supernova/SupernovaApp';
import ComingSoon from './apps/ComingSoon';
import FlightDebriefApp from './flightdebrief/FlightDebriefApp';
import { AdminPage } from './admin/AdminPage';
import { initAnalytics, trackScreen } from './lib/matomo';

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

export default function App() {
  const [choice, setChoice] = useState<LandingChoice | null>(() => readChoiceFromHash());
  const [admin, setAdmin] = useState(isAdminRoute);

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

  if (admin) return <AdminPage onExit={exitAdmin} />;
  if (choice === 'satcom') return <SatelliteCommsApp onBack={backToLanding} />;
  if (choice === 'supernova') return <SupernovaApp onBack={backToLanding} />;
  if (choice === 'groundcom') return <ComingSoon title="תקשורת קרקעית" onBack={backToLanding} />;
  if (choice === 'flightdebrief') return <FlightDebriefApp onBack={backToLanding} />;
  return <Landing onChoose={choose} />;
}
