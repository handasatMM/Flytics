/**
 * Remembers which base map layer the operator last picked, across every
 * StaticMapCanvas/MapCanvas mount (search screen <-> debrief view, or
 * switching flights) — without this, a fresh map mount always falls back to
 * attachConfiguredMapLayers' own default (offline tiles, if present), so
 * picking a WMS layer never "stuck" once the operator navigated away.
 *
 * Deliberately a browser-side preference (localStorage), not a server-side
 * admin setting: this is "what THIS operator was last looking at", not
 * shared config. It's therefore unaffected by a pod restart regardless -
 * localStorage lives in the browser, not the pod.
 */

const STORAGE_KEY = 'flytics.mapLayer.v1';

export function getSavedMapLayer(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function saveMapLayer(name: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, name);
  } catch {
    // Storage unavailable/full - the layer just won't be remembered next
    // time, which is exactly today's behaviour. Never let this break the map.
  }
}
