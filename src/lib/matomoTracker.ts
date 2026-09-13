/**
 * Matomo usage tracking, configured at runtime from the pod's environment
 * (FLYTICS_MATOMO_URL / FLYTICS_MATOMO_SITE_ID — see deploy/openshift/app.yaml),
 * not baked into the build. The Matomo server's address isn't known when
 * this image is built, so nothing here is hard-coded: the app asks the
 * backend for it on start and only wires up the tracker if it gets a
 * usable answer.
 *
 * THE RULE FOR THIS WHOLE FILE: analytics must never be able to break the
 * app. Every path fails silently and leaves the app running — the Matomo
 * host may be down, unreachable, or simply not configured, and none of that
 * may cost the user their flight debrief. No `throw` here, no rejected
 * promise escapes.
 */

type AnalyticsConfig = {
  matomoUrl: string | null;
  siteId: string | null;
  active: boolean;
};

declare global {
  interface Window {
    _paq?: unknown[][];
  }
}

/** Set once the tracker script has been injected, so a re-render or a second
 *  navigation cannot load Matomo twice (which double-counts every visit). */
let started = false;
let config: AnalyticsConfig | null = null;

/** Queued page view from a navigation that happened before the config
 *  arrived. The first screen is the one most likely to lose its page view
 *  to that race, and it is also the one worth counting most. */
let pendingView: { path: string; title: string } | null = null;

function paq(): unknown[][] {
  // Matomo's contract: push commands onto a plain array before its script
  // exists, and the script replaces it with a real queue that replays them.
  window._paq = window._paq || [];
  return window._paq;
}

async function fetchAnalyticsConfig(): Promise<AnalyticsConfig | null> {
  try {
    const res = await fetch('/api/flightdebrief/analytics-config');
    if (!res.ok) return null;
    return (await res.json()) as AnalyticsConfig;
  } catch {
    return null;
  }
}

/** The settings screen is unlisted — anyone tracking it into an analytics
 *  system would publish the one URL meant to stay unpublished. */
function isAdminPath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower === '/admin' || lower.startsWith('/admin/') || lower.includes('#admin');
}

/** Whether Do Not Track should suppress tracking entirely. Checked before
 *  anything is injected, so a DNT visitor never even requests matomo.js. */
function dntBlocked(): boolean {
  const nav = window.navigator as Navigator & { msDoNotTrack?: string };
  const signal = nav.doNotTrack ?? (window as unknown as { doNotTrack?: string }).doNotTrack ?? nav.msDoNotTrack;
  return signal === '1' || signal === 'yes';
}

/**
 * Reads the settings and, if configured, injects Matomo. Safe to call more
 * than once; only the first call that finds usable settings does anything.
 */
export async function initAnalytics(): Promise<void> {
  if (started) return;

  const cfg = await fetchAnalyticsConfig();
  config = cfg;
  if (!cfg || !cfg.active || !cfg.matomoUrl || !cfg.siteId) return;
  if (dntBlocked()) return;
  started = true;

  const u = cfg.matomoUrl;
  const q = paq();

  // Order matters: queued BEFORE the script tag is added, so these are
  // already waiting when Matomo replaces the array with its own queue.
  q.push(['trackPageView']);
  q.push(['enableLinkTracking']);
  q.push(['setTrackerUrl', u + 'matomo.php']);
  q.push(['setSiteId', cfg.siteId]);

  const script = document.createElement('script');
  script.async = true;
  script.src = u + 'matomo.js';
  // A missing or unreachable Matomo leaves `started` true so we do not retry
  // on every navigation and fill the console with failures. Queued _paq
  // commands simply sit in the array; nothing reads them, nothing breaks.
  script.onerror = () => {
    console.warn(`[analytics] Matomo did not load from ${script.src} — tracking is off for this session.`);
  };
  const firstScript = document.getElementsByTagName('script')[0];
  firstScript?.parentNode?.insertBefore(script, firstScript);

  // Replay the navigation that happened while this request was in flight.
  if (pendingView) {
    const view = pendingView;
    pendingView = null;
    trackScreen(view.path, view.title);
  }
}

/**
 * Records one page view. The app is a single-page app, so Matomo's automatic
 * first-load page view (queued above) is the only one it would ever see —
 * every screen change after that is a state change, not a real navigation,
 * and has to be reported here explicitly.
 */
export function trackScreen(path: string, title: string): void {
  // Navigation before the settings have arrived: remember the latest one and
  // send it once the tracker is up.
  if (!config) {
    pendingView = { path, title };
    return;
  }
  if (!started || !config.active) return;
  if (isAdminPath(path)) return;

  try {
    const q = paq();
    q.push(['setCustomUrl', new URL(path, window.location.origin).toString()]);
    q.push(['setDocumentTitle', title]);
    q.push(['trackPageView']);
  } catch {
    // Never let a page view cost the user a screen.
  }
}
