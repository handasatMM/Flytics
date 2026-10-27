import type { PlatformType } from './types';

/**
 * Pre-rename platform id -> current id. The ONLY place the old ids may appear
 * in the frontend; mirrors backend/flightdebrief/app/lib/platform_ids.py.
 *
 * Nothing in the browser persists a platform id today (the per-platform
 * stores all live on the server, which migrates them itself), but a flight
 * bundle from a backend pod still running the previous build during a rolling
 * deploy can carry an old id — normalizing where one is read keeps the label,
 * the x-axis mode and the per-platform fetches right regardless.
 */
export const LEGACY_PLATFORM_IDS: Readonly<Record<string, PlatformType>> = {
  fixedWing: 'kokhav',
  rotary: 'shoval',
  jet: 'zeek',
  sahron: 'saharon',
};

/** The platform every pre-multi-platform endpoint/store implicitly meant. */
export const DEFAULT_PLATFORM: PlatformType = 'shoval';

/** Maps an old platform id to its current one; a current id (or null) passes
 * through unchanged. */
export function normalizePlatformId(value: string | null | undefined): PlatformType | null {
  if (!value) return null;
  return Object.prototype.hasOwnProperty.call(LEGACY_PLATFORM_IDS, value)
    ? LEGACY_PLATFORM_IDS[value]
    : (value as PlatformType);
}
