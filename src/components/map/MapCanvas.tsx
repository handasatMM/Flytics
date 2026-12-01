// Leaflet 2.x is pure ESM with named exports — the legacy `L.map(...)` /
// `L.tileLayer(...)` / `L.polyline(...)` factories are gone. Everything is a
// class instantiated with `new`. We alias `Map` to `LeafletMap` because the
// unaliased name collides with the built-in `Map` global.
import {
  Map as LeafletMap,
  TileLayer,
  LatLngBounds,
  LayerGroup,
  Polyline,
  type PolylineOptions,
} from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import { useAircraftStore } from '../../features/aircraft/store';
import { AircraftLayer } from './AircraftLayer';
import { TrajectoryLayer } from './TrajectoryLayer';
import { SatelliteLineLayer } from './SatelliteLineLayer';
import { DisconnectionLayer } from './DisconnectionLayer';
import { SatcomUnexplainedDropLayer } from './SatcomUnexplainedDropLayer';
import { attachConfiguredMapLayers } from '../../lib/mapWmsLayer';

/**
 * Full-screen 2D map (PRD §5.2, §8.1).
 *
 * Tile strategy (offline-first):
 *   • By default, use the bundled tile pyramid served from /tiles/{z}/{x}/{y}.png
 *     (public/tiles / tools/tiles.mbtiles — zoom levels 0-9, covers the full world).
 *   • VITE_TILE_URL can override with a custom local/internal tile server URL.
 *   • VITE_TILE_URL="none" (or "graticule") disables tiles and renders only a
 *     lat/lon graticule — useful when you don't want any basemap at all.
 *   • Real imagery only goes to zoom 9 — maxZoom is set deeper than that so
 *     Leaflet's overzoom takes over past maxNativeZoom, scaling the zoom-9
 *     tile up instead of fetching (or storing) anything deeper.
 */

const TILE_ENV = import.meta.env.VITE_TILE_URL as string | undefined;
const NATIVE_ZOOM_ENV = import.meta.env.VITE_TILE_MAX_NATIVE_ZOOM as string | undefined;

// Bundled-tile defaults. Zoom range matches what's shipped in public/tiles.
const DEFAULT_TILE_URL = '/tiles/{z}/{x}/{y}.png';
const DEFAULT_MIN_ZOOM = 1;
const DEFAULT_MAX_NATIVE_ZOOM = 9;
const DEFAULT_MAX_ZOOM = 18;

// A 1×1 transparent PNG used when a tile is missing, so Leaflet doesn't show a
// broken-image icon. Fully offline — no network request.
const BLANK_TILE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function resolveTileConfig(): { url: string | null; minZoom: number; maxZoom: number; maxNativeZoom?: number } {
  const raw = (TILE_ENV ?? '').trim();
  const overrideNative = NATIVE_ZOOM_ENV ? Number(NATIVE_ZOOM_ENV) : undefined;
  if (raw === 'none' || raw === 'graticule') return { url: null, minZoom: 0, maxZoom: 19 };
  if (raw.length > 0) return { url: raw, minZoom: 0, maxZoom: 19, maxNativeZoom: overrideNative };
  return {
    url: DEFAULT_TILE_URL,
    minZoom: DEFAULT_MIN_ZOOM,
    maxZoom: DEFAULT_MAX_ZOOM,
    maxNativeZoom: overrideNative ?? DEFAULT_MAX_NATIVE_ZOOM,
  };
}

export function MapCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const order = useAircraftStore((s) => s.order);
  const aircraft = useAircraftStore((s) => s.aircraft);

  // Mount map once.
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const { url, minZoom, maxZoom, maxNativeZoom } = resolveTileConfig();

    const map = new LeafletMap(containerRef.current, {
      center: [0, 0],
      zoom: Math.max(minZoom, Math.min(3, maxZoom)),
      minZoom,
      maxZoom,
      worldCopyJump: true,
      zoomControl: true,
      attributionControl: false,
      preferCanvas: true, // canvas renderer scales better to many polylines
    });

    // Dark background always shows through gaps (e.g. between tiles at the
    // antimeridian, or if a tile is a blank placeholder).
    map.getContainer().style.background = '#10171f';

    const offlineLayer = url
      ? new TileLayer(url, {
        minZoom,
        maxZoom,
        maxNativeZoom,
        attribution: '',
        errorTileUrl: BLANK_TILE,
        crossOrigin: false,
        noWrap: false,
      }).addTo(map)
      : null;
    if (!offlineLayer) addGraticule(map);
    void attachConfiguredMapLayers(map, offlineLayer, 'מפה פשוטה');

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Fit view to newly loaded aircraft.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || order.length === 0) return;
    const bounds = new LatLngBounds([]);
    let hasAny = false;
    for (const id of order) {
      const a = aircraft[id];
      if (!a) continue;
      const { minLat, maxLat, minLon, maxLon } = a.meta.bbox;
      if (!Number.isFinite(minLat)) continue;
      bounds.extend([minLat, minLon]);
      bounds.extend([maxLat, maxLon]);
      hasAny = true;
    }
    if (hasAny && bounds.isValid()) {
      map.fitBounds(bounds, { padding: [40, 40] });
    }
  }, [order, aircraft]);

  return (
    <div className="map-root">
      <div ref={containerRef} className="map-container" />
      {/* Layer components read the map via context-like ref */}
      {mapRef.current && (
        <>
          {order.map((id) => (
            <TrajectoryLayer key={`traj-${id}`} map={mapRef.current!} aircraftId={id} />
          ))}
          {order.map((id) => (
            <AircraftLayer key={`ac-${id}`} map={mapRef.current!} aircraftId={id} />
          ))}
          {order.map((id) => (
            <DisconnectionLayer key={`disc-${id}`} map={mapRef.current!} aircraftId={id} />
          ))}
          <SatcomUnexplainedDropLayer map={mapRef.current!} />
          <SatelliteLineLayer map={mapRef.current!} />
        </>
      )}
    </div>
  );
}

function addGraticule(map: LeafletMap) {
  // Minimal lat/lon grid rendered in SVG overlay at fixed steps.
  const pane = map.createPane('graticule');
  pane.style.zIndex = '200';
  const layer = new LayerGroup().addTo(map);

  const redraw = () => {
    layer.clearLayers();
    const b = map.getBounds();
    const z = map.getZoom();
    const step = z < 3 ? 30 : z < 5 ? 10 : z < 7 ? 5 : z < 9 ? 1 : 0.25;
    const style: PolylineOptions = {
      color: '#2a3a4d', weight: 1, opacity: 0.6, pane: 'graticule', interactive: false,
    };
    const south = Math.floor(b.getSouth() / step) * step;
    const north = Math.ceil(b.getNorth() / step) * step;
    const west = Math.floor(b.getWest() / step) * step;
    const east = Math.ceil(b.getEast() / step) * step;
    for (let lat = south; lat <= north; lat += step) {
      new Polyline([[lat, west], [lat, east]], style).addTo(layer);
    }
    for (let lon = west; lon <= east; lon += step) {
      new Polyline([[south, lon], [north, lon]], style).addTo(layer);
    }
  };
  redraw();
  map.on('moveend zoomend', redraw);
}
