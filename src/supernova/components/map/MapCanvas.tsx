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
import { useSupernovaStore } from '../../features/aircraft/store';
import { EntityLayer } from './EntityLayer';
import { TrajectoryLayer } from './TrajectoryLayer';
import { DisconnectionLayer } from './DisconnectionLayer';
import { ObstructionClusterLayer } from './ObstructionClusterLayer';
import { BadLinkAreasLayer } from './BadLinkAreasLayer';
import { SupernovaUnexplainedDropLayer } from './UnexplainedDropLayer';
import { attachConfiguredMapLayers } from '../../../lib/mapWmsLayer';

/** Full-screen 2D map — same tile strategy as the satellite-comms app's MapCanvas. */

const TILE_ENV = import.meta.env.VITE_TILE_URL as string | undefined;
const NATIVE_ZOOM_ENV = import.meta.env.VITE_TILE_MAX_NATIVE_ZOOM as string | undefined;

const DEFAULT_TILE_URL = '/tiles/{z}/{x}/{y}.png';
const DEFAULT_MIN_ZOOM = 1;
// The bundled tile pyramid (tools/build-mbtiles.mjs / public/tiles) only has
// real imagery up to zoom 9. maxZoom is set deeper than that so Leaflet's
// overzoom kicks in past maxNativeZoom: it stops fetching new tiles and just
// scales the zoom-9 tile up for closer views instead — deeper zoom with zero
// extra tiles.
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

export function MapCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const order = useSupernovaStore((s) => s.order);
  const aircraft = useSupernovaStore((s) => s.aircraft);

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
      preferCanvas: true,
    });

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
      {mapRef.current && (
        <>
          {order.map((id) => (
            <TrajectoryLayer key={`traj-${id}`} map={mapRef.current!} aircraftId={id} />
          ))}
          {order.map((id) => (
            <EntityLayer key={`ac-${id}`} map={mapRef.current!} aircraftId={id} />
          ))}
          {order.map((id) => (
            <DisconnectionLayer key={`disc-${id}`} map={mapRef.current!} aircraftId={id} />
          ))}
          <ObstructionClusterLayer map={mapRef.current} />
          <BadLinkAreasLayer map={mapRef.current} />
          <SupernovaUnexplainedDropLayer map={mapRef.current} />
        </>
      )}
    </div>
  );
}

function addGraticule(map: LeafletMap) {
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
