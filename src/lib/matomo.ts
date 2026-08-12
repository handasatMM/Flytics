/**
 * Matomo tracking, configured at runtime from the settings screen.
 *
 * The Matomo server does not exist when this image is built and its address is
 * not known, so nothing here is baked in: the app asks the backend for the
 * settings on start and wires up the tracker only if it gets a usable answer.
 *
 * THE RULE FOR THIS WHOLE FILE: analytics must never be able to break the app.
 * Every path fails silently and leaves the app running. A closed network makes
 * that more than a formality — the Matomo host may be down, unreachable, or
 * simply never deployed, and none of those may cost the user their flight
 * debrief. There is no `throw` here, and no rejected promise escapes.
 */

export type AnalyticsConfig = {
  version: number;
  updatedAt: number | null;
  enabled: boolean;
  baseUrl: string;
  siteId: string;
  scriptPath: string;
  trackerPath: string;
  trackAdmin: boolean;
  cookiesDisabled: boolean;
  respectDnt: boolean;
  heartbeatSec: number;
  customPaq: string;
  configured: boolean;
  active: boolean;
  missing: string[];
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

/** Queued page view from a navigation that happened before the config arrived.
 *  The first screen is the one most likely to lose its page view to that race,
 *  and it is also the one worth counting most. */
let pendingView: { path: string; title: string } | null = null;

function paq(): unknown[][] {
  // Matomo's contract: push commands onto a plain array before its script
  // exists, and the script replaces it with a real queue that replays them.
  window._paq = window._paq || [];
  return window._paq;
}

export async function fetchAnalyticsConfig(): Promise<AnalyticsConfig | null> {
  try {
    const res = await fetch('/api/flightdebrief/analytics-config');
    if (!res.ok) return null;
    return ((await res.json()) as { config?: AnalyticsConfig }).config ?? null;
  } catch {
    return null;
  }
}

export async function saveAnalyticsConfig(next: Partial<AnalyticsConfig>): Promise<AnalyticsConfig> {
  const res = await fetch('/api/flightdebrief/analytics-config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(next),
  });
  if (!res.ok) {
    // The admin screen is the one caller that DOES want to hear about failure —
    // silently swallowing a rejected save would show "saved" over a config the
    // server refused.
    let message = `Failed to save analytics settings (${res.status}).`;
    try {
      const body = await res.json();
      if (body?.error?.message) message = body.error.message as string;
    } catch { /* keep the status-based message */ }
    throw new Error(message);
  }
  return ((await res.json()) as { config: AnalyticsConfig }).config;
}

/** Each line of `customPaq` is one `_paq.push` argument as a JSON array.
 *  Lines that are blank, commented, or not valid JSON arrays are skipped —
 *  a typo in an optional escape hatch must not stop the tracker from starting. */
function applyCustomPaq(raw: string): void {
  for (const line of (raw || '').split('\n')) {
    const text = line.trim();
    if (!text || text.startsWith('//') || text.startsWith('#')) continue;
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) paq().push(parsed);
    } catch {
      // Ignored on purpose: see above.
    }
  }
}

/**
 * Reads the settings and, if tracking is on and configured, injects Matomo.
 * Safe to call more than once; only the first call that finds usable settings
 * does anything.
 */
export async function initAnalytics(): Promise<void> {
  if (started) return;

  const cfg = await fetchAnalyticsConfig();
  config = cfg;
  if (!cfg || !cfg.active) return;
  // Checked before anything is injected, so a Do Not Track visitor never even
  // requests matomo.js — rather than loading the tracker and then asking it not
  // to track.
  if (dntBlocked(cfg)) return;
  started = true;

  const base = cfg.baseUrl.endsWith('/') ? cfg.baseUrl : `${cfg.baseUrl}/`;
  const q = paq();

  // Order matters: these have to be queued BEFORE the script tag is added, so
  // they are already waiting when Matomo replaces the array with its queue.
  if (cfg.cookiesDisabled) q.push(['disableCookies']);
  if (cfg.heartbeatSec > 0) q.push(['enableHeartBeatTimer', cfg.heartbeatSec]);
  q.push(['setTrackerUrl', base + cfg.trackerPath]);
  q.push(['setSiteId', cfg.siteId]);
  applyCustomPaq(cfg.customPaq);

  const script = document.createElement('script');
  script.async = true;
  script.src = base + cfg.scriptPath;
  // A missing or unreachable Matomo leaves `started` true so we do not retry on
  // every navigation and fill the console with failures. Queued _paq commands
  // simply sit in the array; nothing reads them, nothing breaks.
  script.onerror = () => {
    console.warn(`[analytics] Matomo did not load from ${script.src} — tracking is off for this session.`);
  };
  document.head.appendChild(script);

  // Replay the navigation that happened while this request was in flight.
  if (pendingView) {
    const view = pendingView;
    pendingView = null;
    trackScreen(view.path, view.title);
  }
}

/**
 * Records one page view. The app is a single-page app, so Matomo's automatic
 * first-load page view is the only one it would ever see — every screen change
 * after that is a state change, not a navigation, and has to be reported here.
 */
export function trackScreen(path: string, title: string): void {
  // Navigation before the settings have arrived: remember the latest one and
  // send it once the tracker is up.
  if (!config) {
    pendingView = { path, title };
    return;
  }
  if (!started || !config.active) return;

  // Honours the "keep the settings screen out of analytics" switch. Checked
  // here rather than at the call site so there is exactly one place that can
  // get it wrong.
  if (!config.trackAdmin && isAdminPath(path)) return;

  try {
    const q = paq();
    q.push(['setCustomUrl', new URL(path, window.location.origin).toString()]);
    q.push(['setDocumentTitle', title]);
    q.push(['trackPageView']);
  } catch {
    // Never let a page view cost the user a screen.
  }
}

function isAdminPath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower === '/admin' || lower.startsWith('/admin/') || lower.includes('#admin');
}

/** Whether Do Not Track should suppress tracking. Matomo enforces its own DNT
 *  setting server-side too; this is the client half, applied before the tracker
 *  is ever loaded so a DNT visitor does not even fetch matomo.js. */
export function dntBlocked(cfg: AnalyticsConfig | null): boolean {
  if (!cfg?.respectDnt) return false;
  const nav = window.navigator as Navigator & { msDoNotTrack?: string };
  const signal = nav.doNotTrack ?? (window as unknown as { doNotTrack?: string }).doNotTrack ?? nav.msDoNotTrack;
  return signal === '1' || signal === 'yes';
}
