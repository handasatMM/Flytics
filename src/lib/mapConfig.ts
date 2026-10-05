/**
 * Extra background maps (WMS — e.g. a MapProxy server), configured at
 * runtime from the pod's environment (FLYTICS_WMS_LAYERS_JSON — see
 * deploy/openshift/app.yaml), not baked into the build. Every map in the app
 * fetches this once and, if it got usable entries, offers them alongside the
 * offline tiles — see mapWmsLayer.ts.
 *
 * Same rule as the old Matomo config had: this must never be able to break
 * the app. A missing/unreachable backend, or nothing configured, just means
 * no extra layer options show up — every path here resolves, none throws.
 */

export type MapLayerRole = 'base' | 'overlay';

export type MapLayerConfig = {
  /** Shown as this layer's entry in the map's layer switcher. */
  name: string;
  /** A WMS GetMap URL — either a bare service endpoint or a full request
   * already carrying `LAYERS`/`FORMAT`/etc as query params. See
   * mapWmsLayer.ts's splitWmsUrl for exactly what's accepted. */
  url: string;
  /** 'base': one alternative background among others (offline tiles, or
   * another base layer) — mutually exclusive, radio-button style.
   * 'overlay': drawn on top of whichever base is active, independently
   * toggleable — for things like a transparent borders/labels layer. */
  role: MapLayerRole;
};

export type MapConfig = {
  layers: MapLayerConfig[];
  /** Name of the base layer a browser with no saved choice should start on.
   * Null means "no preference", and the old first-one-wins order applies. */
  defaultLayer?: string | null;
};

const EMPTY: MapConfig = { layers: [], defaultLayer: null };

let cached: Promise<MapConfig> | null = null;

/** Fetched once per page load and reused by every map instance — there is
 * exactly one answer for the whole app, and re-fetching per map would just
 * be N identical requests racing each other. */
export function fetchMapConfig(): Promise<MapConfig> {
  if (!cached) {
    cached = fetch('/api/flightdebrief/map-config')
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { layers?: MapLayerConfig[]; defaultLayer?: string | null } | null) => ({
        layers: Array.isArray(body?.layers) ? body.layers : [],
        defaultLayer: typeof body?.defaultLayer === 'string' ? body.defaultLayer : null,
      }))
      .catch(() => EMPTY);
  }
  return cached;
}
