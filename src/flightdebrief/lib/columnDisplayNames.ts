/**
 * Admin-editable Hebrew display name per raw column name (see the "שמות
 * בעברית" admin tab / column_display_names_store.py) — applied purely at
 * the display layer everywhere a column name is shown to the user. The app
 * keeps using the raw column name as the actual data key everywhere else;
 * this only swaps what text renders for it.
 *
 * Fetched once per platform per page load and reused by every consumer, same
 * caching shape as mapConfig.ts's fetchMapConfig — there is exactly one
 * answer per platform for the whole app, and re-fetching per component would
 * just be N identical requests racing each other. Never throws: a
 * missing/unreachable backend just means every column falls back to its raw
 * name, same as before this existed.
 */

import type { PlatformType } from './types';

export type ColumnDisplayNames = Record<string, string>;

const EMPTY: ColumnDisplayNames = {};

const cache = new Map<PlatformType, Promise<ColumnDisplayNames>>();

/** Drops the memoised answer so the next read refetches — see
 * columnCodebook.ts's invalidateCodebook for why this is needed and why it is
 * called from the save in api.ts rather than from the admin card. */
export function invalidateColumnDisplayNames(platform?: PlatformType): void {
  if (platform) cache.delete(platform); else cache.clear();
}

export function fetchColumnDisplayNames(platform: PlatformType): Promise<ColumnDisplayNames> {
  let entry = cache.get(platform);
  if (!entry) {
    entry = fetch(`/api/flightdebrief/column-display-names?platform=${platform}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { names?: { labelByColumn?: ColumnDisplayNames } } | null) => (
        body?.names?.labelByColumn && typeof body.names.labelByColumn === 'object'
          ? body.names.labelByColumn
          : EMPTY
      ))
      .catch(() => EMPTY);
    cache.set(platform, entry);
  }
  return entry;
}

/** The Hebrew label for a column, or the raw name itself when nothing was
 * ever set for it — this is the one place every display surface should call
 * through rather than rendering a raw column name directly. */
export function displayName(names: ColumnDisplayNames, columnName: string): string {
  return names[columnName] ?? columnName;
}
