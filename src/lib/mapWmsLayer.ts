import {
  Control, CRS, LayerGroup, TileLayer, type Layer, type LayersControlEvent, type Map as LeafletMap,
} from 'leaflet';
import { fetchMapConfig, type MapLayerConfig } from './mapConfig';
import { getSavedMapLayer, saveMapLayer } from './mapLayerPreference';

// Every map in this app is created with Leaflet's default CRS (EPSG:3857 —
// none of the MapCanvas components pass a custom `crs` option), so a
// TileLayer.WMS with no `crs` of its own silently requests tiles in EPSG:3857
// regardless of what the operator's URL actually says. A server that only
// serves EPSG:4326 (very common for a plain WMS `srs=`/`crs=` query param
// copied out of a demo page) then answers with an error instead of a tile,
// which renders as nothing — the exact "layer shows up in the switcher but
// stays blank" symptom this maps the URL's own srs/crs param to fix.
const NAMED_CRS: Record<string, CRS> = {
  'epsg:4326': CRS.EPSG4326,
  'epsg:3857': CRS.EPSG3857,
  'epsg:900913': CRS.EPSG3857, // common alias some older WMS servers use
  'epsg:3395': CRS.EPSG3395,
};

function resolveCrs(params: Record<string, string>): CRS | undefined {
  const raw = (params.crs ?? params.srs ?? '').trim().toLowerCase();
  return raw ? NAMED_CRS[raw] : undefined;
}

/**
 * Splits a WMS URL into (service endpoint, query params).
 *
 * `TileLayer.WMS` wants the bare service endpoint plus an options object —
 * it builds the per-tile GetMap query itself (bbox/width/height/srs change
 * every request). But the URL an operator has is often a full GetMap request
 * already carrying `LAYERS`/`FORMAT`/etc — e.g. copied out of a MapProxy demo
 * page, or built from what Tableau's own "Add WMS Map" dialog accepted —
 * and those have to be lifted into the options object rather than left on
 * the base URL, or Leaflet would send a second, conflicting `?LAYERS=...`.
 */
function splitWmsUrl(raw: string): { base: string; params: Record<string, string> } {
  try {
    const url = new URL(raw, window.location.href);
    const params: Record<string, string> = {};
    url.searchParams.forEach((value, key) => { params[key.toLowerCase()] = value; });
    url.search = '';
    return { base: url.toString(), params };
  } catch {
    return { base: raw, params: {} };
  }
}

/** Builds one configured layer's WMS tile layer. */
function buildWmsLayer(config: MapLayerConfig) {
  const { base, params } = splitWmsUrl(config.url);
  // `layers` is the standard WMS query parameter. `wms_layer` (underscore)
  // is accepted too — some MapProxy demo pages hand out links shaped that
  // way instead of a real GetMap request.
  const layers = params.layers ?? params.wms_layer ?? '';
  if (!layers) {
    console.warn(
      `[map] "${config.name}" has no WMS layer name in its URL (neither \`layers\` nor `
      + '`wms_layer` as a query parameter) — this background may come back empty.',
    );
  }
  const crs = resolveCrs(params);
  return new TileLayer.WMS(base, {
    layers,
    format: params.format ?? 'image/png',
    // Overlays (borders/labels) default to transparent so the base map shows
    // through; base layers default opaque. Either is overridden by the URL's
    // own `transparent` param when it has one.
    transparent: (params.transparent ?? (config.role === 'overlay' ? 'true' : 'false')).toLowerCase() === 'true',
    version: params.version ?? '1.1.1',
    ...(params.styles ? { styles: params.styles } : {}),
    ...(crs ? { crs } : {}),
  });
}

/** A live handle onto the base layers this call configured — lets a caller
 * (currently only the flight-debrief PDF export) temporarily force a specific
 * basemap for a capture and put it back afterward, independent of whatever
 * the operator has toggled in the switcher on screen. */
export type MapLayerHandle = {
  /** Configured base layer names, switcher order, offline included when present. */
  baseNames: string[];
  /** The offline layer's own name within `baseNames`/`setActiveBase`, or null
   * when there is no offline layer (graticule mode). Callers that only know
   * an abstract "offline" sentinel (see ReportMapSourceCard.tsx) resolve it
   * through this rather than assuming any particular label string. */
  offlineName: string | null;
  /** Which base layer is currently active, or null if somehow none is. */
  getActiveBaseName(): string | null;
  /** Switches the active base layer. No-op returning false if `name` isn't
   * one of `baseNames` — callers should treat that as "leave it as is". */
  setActiveBase(name: string): boolean;
};

/**
 * Adds every configured WMS layer (see FLYTICS_WMS_LAYERS_JSON in
 * deploy/openshift/app.yaml) alongside whatever offline layer the caller
 * already created, plus a switcher control so the operator can pick between
 * them. Fully optional and additive — with nothing configured this does
 * nothing, and the app's existing single-basemap behaviour is unchanged.
 *
 * Every configured 'overlay' layer (e.g. a transparent borders/country-names
 * layer) rides along with EVERY configured WMS 'base' layer as one
 * indivisible switcher entry (a Leaflet LayerGroup combining both), rather
 * than being its own independently-toggleable checkbox — a deployment with
 * one WMS base + one overlay therefore shows exactly two switcher options
 * (offline, and the combined WMS base+overlay), not three. The offline
 * layer never gets an overlay folded in, since it isn't sourced from
 * `cfg.layers` at all — it stays its own standalone option.
 *
 * `offlineLayer` is `null` in graticule mode (no offline tiles at all): the
 * first configured base layer becomes the map's default in that case, since
 * there is nothing else to show without opening the switcher. Either way,
 * a base layer the operator previously picked (see mapLayerPreference.ts)
 * overrides that default, so it survives navigating to a fresh map mount.
 */
export async function attachConfiguredMapLayers(
  map: LeafletMap,
  offlineLayer: TileLayer | null,
  offlineLabel: string,
): Promise<MapLayerHandle> {
  // The map can be torn down while the config is in flight (leaving the
  // module quickly, or StrictMode's double mount in dev); adding a layer to a
  // removed map throws inside Leaflet.
  let removed = false;
  map.once('unload', () => { removed = true; });
  const cfg = await fetchMapConfig();

  const overlayLayers: Layer[] = cfg.layers
    .filter((l) => l.role === 'overlay')
    .map((l) => buildWmsLayer(l));

  const baseLayers: Record<string, Layer> = {};
  if (offlineLayer) baseLayers[offlineLabel] = offlineLayer;

  // The first CONFIGURED base layer, which is what a deployment that bothered
  // to configure one is asking to see.
  let firstConfiguredBase: string | null = null;
  for (const layerConfig of cfg.layers) {
    if (layerConfig.role === 'overlay') continue;
    const wmsLayer = buildWmsLayer(layerConfig);
    baseLayers[layerConfig.name] = overlayLayers.length > 0
      ? new LayerGroup([wmsLayer, ...overlayLayers])
      : wmsLayer;
    if (firstConfiguredBase === null) firstConfiguredBase = layerConfig.name;
  }

  // A configured base layer beats the built-in offline tiles. Those tiles are
  // what a deployment falls back to when nothing else is available, not a
  // preference — so while they used to win by being registered first, a
  // deployment that had gone to the trouble of configuring a real basemap
  // still opened on the offline raster and every operator had to pick the
  // real one by hand, once per browser. Configuring a base layer IS the
  // decision; it no longer needs FLYTICS_DEFAULT_MAP_LAYER to be repeated
  // alongside it. A deployment with no configured base is unaffected, and one
  // that genuinely wants to open on the offline tiles still can, by naming
  // them in FLYTICS_DEFAULT_MAP_LAYER.
  const fallbackDefaultName = firstConfiguredBase
    ?? (offlineLayer ? offlineLabel : null);

  // Order of preference, strongest first:
  //   1. what this operator last picked - a deliberate choice, never overridden
  //   2. the deployment's configured default (FLYTICS_DEFAULT_MAP_LAYER)
  //   3. the first configured base layer, falling back to the offline tiles
  const saved = getSavedMapLayer();
  const configuredDefault = cfg.defaultLayer && baseLayers[cfg.defaultLayer]
    ? cfg.defaultLayer
    : null;
  const activeName = (saved && baseLayers[saved])
    ? saved
    : configuredDefault ?? fallbackDefaultName;
  if (activeName && !removed) baseLayers[activeName].addTo(map);

  // A switcher with a single option is nothing to switch between — same
  // "does nothing when unconfigured" behaviour as before, only the handle
  // below is new.
  if (Object.keys(baseLayers).length > 1 && !removed) {
    // bottomleft: clear of the zoom control (topleft) and every other
    // floating panel in this app (search filters and results sit top-*,
    // 1.25rem in). Supernova's own "bad link areas" legend also lives in this
    // corner — Leaflet stacks multiple controls sharing one corner in a
    // column with their own margin rather than drawing them on top of each
    // other, so the two coexist without overlapping.
    new Control.Layers(baseLayers, {}, { position: 'bottomleft' }).addTo(map);
    // Fires only from the control's own click handler (Leaflet's internal
    // _onInputClick), never for a programmatic setActiveBase call — safe to
    // persist unconditionally, won't fight the PDF export's own temporary
    // force/restore of the active base during a capture.
    map.on('baselayerchange', (e: LayersControlEvent) => saveMapLayer(e.name));
  }

  return {
    baseNames: Object.keys(baseLayers),
    offlineName: offlineLayer ? offlineLabel : null,
    getActiveBaseName: () => Object.keys(baseLayers).find((name) => map.hasLayer(baseLayers[name])) ?? null,
    setActiveBase: (name) => {
      const target = baseLayers[name];
      if (!target) return false;
      // Mirrors what Leaflet's own Control.Layers does on a radio click —
      // remove every other base, add the target. The control listens for the
      // map's own layeradd/layerremove events, so its UI stays in sync with
      // this even though the switch didn't come from a click on it.
      for (const [n, layer] of Object.entries(baseLayers)) {
        if (n !== name && map.hasLayer(layer)) map.removeLayer(layer);
      }
      if (!map.hasLayer(target)) target.addTo(map);
      return true;
    },
  };
}

/**
 * One WMS GetMap request covering `bbox` (EPSG:3857 metres) at exactly
 * `width` x `height`.
 *
 * WMS takes an arbitrary bounding box and image size, so a report map is a
 * single request rather than a grid of tiles — simpler and faster than the
 * XYZ path, not slower. Used by the PDF export so a deployment whose report
 * basemap is a WMS layer gets that layer, instead of silently falling back to
 * the offline tiles.
 */
export function wmsGetMapUrl(
  config: MapLayerConfig,
  bbox: { minX: number; minY: number; maxX: number; maxY: number },
  width: number,
  height: number,
): string {
  const { base, params } = splitWmsUrl(config.url);
  const layers = params.layers ?? params.wms_layer ?? '';
  const search = new URLSearchParams({
    service: 'WMS',
    request: 'GetMap',
    // 1.1.1 rather than 1.3.0: 1.3.0 flips axis order for some CRSs, which
    // produces a correct-looking request that returns the map sideways. 1.1.1
    // is unambiguous and universally supported.
    version: '1.1.1',
    layers,
    styles: params.styles ?? '',
    format: params.format ?? 'image/png',
    transparent: 'false',
    srs: 'EPSG:3857',
    bbox: `${bbox.minX},${bbox.minY},${bbox.maxX},${bbox.maxY}`,
    width: String(width),
    height: String(height),
  });
  // Anything else the operator put in the configured URL (an API key, a
  // custom style) rides along, without overriding what we just set.
  for (const [k, v] of Object.entries(params)) {
    if (!search.has(k)) search.set(k, v);
  }
  return `${base}?${search.toString()}`;
}
