import {
  Map as LeafletMap, TileLayer, LatLngBounds, Polyline, CircleMarker, LayerGroup,
} from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import type { FlightDebriefBundle } from '../../lib/apiTypes';
import { PHASE_COLORS } from '../../lib/flightPhases';

/**
 * Non-animated map for the Flight Debrief section: unlike the satcom/Supernova
 * maps, there is no playback cursor — a selected flight's whole route is drawn
 * at once. With no flight selected it's just the base map (matches the search
 * screen mockup, which shows no markers).
 */

const TILE_ENV = import.meta.env.VITE_TILE_URL as string | undefined;
const NATIVE_ZOOM_ENV = import.meta.env.VITE_TILE_MAX_NATIVE_ZOOM as string | undefined;

const DEFAULT_TILE_URL = '/tiles/{z}/{x}/{y}.png';
const DEFAULT_MIN_ZOOM = 1;
const DEFAULT_MAX_NATIVE_ZOOM = 9;
const DEFAULT_MAX_ZOOM = 18;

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

// Default view: eastern Mediterranean, matching the search-screen mockup.
const DEFAULT_CENTER: [number, number] = [32.3, 33.5];
const DEFAULT_ZOOM = 6;

type Props = {
  flight?: FlightDebriefBundle | null;
};

export function StaticMapCanvas({ flight }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const routeLayerRef = useRef<LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const { url, minZoom, maxZoom, maxNativeZoom } = resolveTileConfig();

    const map = new LeafletMap(containerRef.current, {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      minZoom,
      maxZoom,
      worldCopyJump: true,
      zoomControl: true,
      attributionControl: false,
      // No canvas renderer here (unlike the live-playback maps): this map only ever
      // draws a few dozen phase segments, and Leaflet's canvas renderer can fire a
      // queued rAF redraw against a torn-down context when this map unmounts right as
      // another StaticMapCanvas mounts (search screen -> debrief view). SVG avoids it.
    });
    map.getContainer().style.background = '#10171f';

    if (url) {
      new TileLayer(url, {
        minZoom, maxZoom, maxNativeZoom,
        attribution: '', errorTileUrl: BLANK_TILE, crossOrigin: false, noWrap: false,
      }).addTo(map);
    }

    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    routeLayerRef.current?.remove();
    routeLayerRef.current = null;

    if (!flight) return;
    const { lat, lon } = flight.raw;
    // Real reported flight-mode segments (dynamically colored by the backend)
    // take priority over the guessed climb/cruise/descent phases when present.
    const modeSegments = flight.stats.flightModeSegments;
    const segments = modeSegments && modeSegments.length > 0
      ? modeSegments.map((s) => ({ startIdx: s.startIdx, endIdx: s.endIdx, color: s.colorHex }))
      : flight.stats.flightPhases.map((s) => ({ startIdx: s.startIdx, endIdx: s.endIdx, color: PHASE_COLORS[s.phase] }));
    const validIdx: number[] = [];
    for (let i = 0; i < lat.length; i++) {
      if (Number.isFinite(lat[i]) && Number.isFinite(lon[i])) validIdx.push(i);
    }
    if (validIdx.length === 0) return;

    const group = new LayerGroup().addTo(map);

    // Dotted, phase-colored trail: a dashed round-cap polyline reads as a chain of dots
    // without instantiating one CircleMarker per sample (route can be thousands of points).
    for (const seg of segments) {
      const segIdx = validIdx.filter((i) => i >= seg.startIdx && i <= seg.endIdx);
      if (segIdx.length < 2) continue;
      const pts = segIdx.map((i): [number, number] => [lat[i], lon[i]]);
      new Polyline(pts, {
        color: seg.color, weight: 5, opacity: 0.9,
        dashArray: '1 8', lineCap: 'round', interactive: false,
      }).addTo(group);
    }

    const allPts = validIdx.map((i): [number, number] => [lat[i], lon[i]]);
    new CircleMarker(allPts[0], {
      radius: 6, color: '#ffffff', weight: 2, fillColor: '#2ecc71', fillOpacity: 1,
    }).addTo(group);
    new CircleMarker(allPts[allPts.length - 1], {
      radius: 6, color: '#ffffff', weight: 2, fillColor: '#e74c3c', fillOpacity: 1,
    }).addTo(group);

    routeLayerRef.current = group;

    const bounds = new LatLngBounds(allPts);
    // animate: false — an animated fitBounds can still be mid-transition when this view
    // unmounts (e.g. clicking "back" right after selecting a flight), and Leaflet's
    // zoom-transition-end callback then fires against an already torn-down map.
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [48, 48], animate: false });
  }, [flight]);

  return (
    <div className="map-root">
      <div ref={containerRef} className="map-container" />
    </div>
  );
}
