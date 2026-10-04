/**
 * Admin-editable "codebook": human labels for a raw column's coded value
 * (see the "מילון" admin tab / column_codebook_store.py) — applied purely at
 * the display layer everywhere a column's raw value is shown as text (the
 * flight-mode legend, the Personal Dashboard's raw-value cells and graphs).
 * Every stat/threshold/chart/event-log computation keeps using the actual
 * raw values untouched; this only swaps what text renders for one.
 *
 * Keyed by raw column name, same as columnDisplayNames.ts — lets the admin
 * pick ANY column the DB/file has, not only ones wired to an app role. The
 * one place that needs a role's value translated rather than a raw column's
 * (the flight-mode legend, which reads `raw.flightMode`) resolves the role's
 * currently-mapped column first (see FlightDebriefView.tsx) and looks that
 * column up here like any other.
 *
 * Fetched once per platform per page load and reused by every consumer, same
 * caching shape as columnDisplayNames.ts. Never throws: a missing/unreachable
 * backend just means every value falls back to its raw form, same as before
 * this existed.
 */

import type { PlatformType } from './types';

/** raw column name -> { rawValue -> label } */
export type Codebook = Record<string, Record<string, string>>;

const EMPTY: Codebook = {};

const cache = new Map<PlatformType, Promise<Codebook>>();

/**
 * Drops the memoised answer so the next read goes back to the server.
 *
 * The cache lives for the life of the page, and the admin screen is a
 * client-side route — so without this, saving a dictionary and returning to
 * the app kept serving whatever had been fetched earlier in the session, and
 * the new labels only appeared after a hard reload. Called from api.ts's
 * saveColumnCodebook rather than from the admin card, so a future caller
 * cannot save and forget to invalidate.
 */
export function invalidateCodebook(platform?: PlatformType): void {
  if (platform) cache.delete(platform); else cache.clear();
}

export function fetchCodebook(platform: PlatformType): Promise<Codebook> {
  let entry = cache.get(platform);
  if (!entry) {
    entry = fetch(`/api/flightdebrief/column-codebook?platform=${platform}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { codebook?: { labelsByColumn?: Codebook } } | null) => (
        body?.codebook?.labelsByColumn && typeof body.codebook.labelsByColumn === 'object'
          ? body.codebook.labelsByColumn
          : EMPTY
      ))
      .catch(() => EMPTY);
    cache.set(platform, entry);
  }
  return entry;
}

/** The label for `column`'s raw value, or the raw value itself (stringified)
 * when nothing was ever set for it — this is the one place every display
 * surface should call through rather than rendering a raw coded value
 * directly. `rawValue` may be a number (numeric columns) or a string; the
 * codebook's own keys are always strings. */
export function translateValue(codebook: Codebook, column: string, rawValue: number | string | null): string {
  if (rawValue === null) return '—';
  return codebook[column]?.[String(rawValue)] ?? String(rawValue);
}
