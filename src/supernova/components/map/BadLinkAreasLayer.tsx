import L from 'leaflet';
import { useEffect, useMemo, useRef } from 'react';
import { useSupernovaStore } from '../../features/aircraft/store';
import { signalQualityColor } from '../../lib/colors';
import { parseGpsBinary } from '../../lib/geo/gpsStatus';
import { haversineKm } from '../../../lib/geo/distance';

type Props = { map: L.Map };

/**
 * Rule-based "problem area" markers — low signal quality (<40%, per
 * signalQualityColor) or a false GPS-ready flag — deduplicated by distance so
 * a long dwell in one bad spot doesn't paint hundreds of overlapping circles.
 * Complements ObstructionClusterLayer (DBSCAN over the `obstructions` column):
 * this one is a fixed threshold rule over signal/GPS status instead, so it
 * catches degradation that never got flagged as an explicit obstruction.
 */
export function BadLinkAreasLayer({ map }: Props) {
  const aircraft = useSupernovaStore((s) => s.aircraft);
  const order = useSupernovaStore((s) => s.order);
  const visible = useSupernovaStore((s) => s.visible);
  const enabled = useSupernovaStore((s) => s.showBadLinkAreas);
  const radiusKm = useSupernovaStore((s) => s.badLinkAreaRadiusKm);

  const layerRef = useRef<L.LayerGroup | null>(null);
  const legendRef = useRef<L.Control | null>(null);

  useEffect(() => {
    const layer = L.layerGroup();
    layer.addTo(map);
    layerRef.current = layer;
    return () => {
      layer.remove();
      layerRef.current = null;
    };
  }, [map]);

  const badAreas = useMemo(() => {
    if (!enabled) return [];
    const radius = Math.max(0.05, radiusKm);
    const areas: BadArea[] = [];
    for (const id of order) {
      if (visible[id] === false) continue;
      const a = aircraft[id];
      if (!a) continue;

      const perAircraft: BadArea[] = [];
      let lastKept: { lat: number; lon: number } | null = null;
      const n = a.raw.lat.length;
      for (let i = 0; i < n; i++) {
        const altM = a.raw.altitude[i];
        const lat = a.raw.lat[i];
        const lon = a.raw.lon[i];
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

        const sq = a.raw.signalQuality[i];
        const gpsFalse = parseGpsBinary(a.raw.gpsReady[i]) === false;
        const signalRed = Number.isFinite(sq) && signalQualityColor(sq).name === 'red';
        if (!gpsFalse && !signalRed) continue;

        if (lastKept && haversineKm(lastKept.lat, lastKept.lon, lat, lon) < radius * 0.75) {
          continue;
        }
        lastKept = { lat, lon };
        perAircraft.push({
          aircraftLabel: a.label,
          lat,
          lon,
          altM,
          signalQuality: sq,
          gpsFalse,
          signalRed,
        });
      }

      const maxAreasPerAircraft = 900;
      if (perAircraft.length <= maxAreasPerAircraft) {
        areas.push(...perAircraft);
      } else {
        const stride = Math.ceil(perAircraft.length / maxAreasPerAircraft);
        for (let i = 0; i < perAircraft.length; i += stride) areas.push(perAircraft[i]!);
        const last = perAircraft[perAircraft.length - 1]!;
        if (areas[areas.length - 1] !== last) areas.push(last);
      }
    }
    return areas;
  }, [aircraft, order, visible, enabled, radiusKm]);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!enabled) return;
    const radiusM = Math.max(0.05, radiusKm) * 1000;
    for (const area of badAreas) {
      const circle = L.circle([area.lat, area.lon], {
        radius: radiusM,
        color: '#c0392b',
        weight: 1,
        opacity: 0.75,
        fillColor: '#c0392b',
        fillOpacity: 0.28,
        interactive: true,
      });
      const reasons = [
        area.signalRed ? 'Low signal' : null,
        area.gpsFalse ? 'GPS not ready' : null,
      ].filter(Boolean).join(' + ');
      const sqText = Number.isFinite(area.signalQuality) ? `${area.signalQuality.toFixed(1)}%` : '—';
      circle.bindTooltip(
        `<div>` +
        `<strong>${escapeHtml(area.aircraftLabel)}</strong><br/>` +
        `<span style="color:#e74c3c">${reasons}</span><br/>` +
        `Signal · ${sqText}<br/>` +
        `Altitude · ${Number.isFinite(area.altM) ? `${area.altM.toFixed(0)} m` : '—'}` +
        `</div>`,
        { direction: 'top', sticky: true },
      );
      circle.addTo(layer);
    }
  }, [badAreas, enabled, radiusKm]);

  useEffect(() => {
    if (legendRef.current) {
      legendRef.current.remove();
      legendRef.current = null;
    }
    if (!enabled) return;
    const legend = new L.Control({ position: 'bottomleft' });
    legend.onAdd = () => {
      const div = L.DomUtil.create('div', 'hex-legend');
      div.innerHTML = `
        <div class="hex-legend-title">Bad link / GPS areas</div>
        <div class="hex-legend-sub">${radiusKm} km radius</div>
        <div class="hex-legend-scale">
          <span style="background:#c0392b"></span><label>Signal &lt; 40% or GPS not ready</label>
        </div>
      `;
      return div;
    };
    legend.addTo(map);
    legendRef.current = legend;
    return () => {
      if (legendRef.current) {
        legendRef.current.remove();
        legendRef.current = null;
      }
    };
  }, [map, enabled, radiusKm]);

  return null;
}

type BadArea = {
  aircraftLabel: string;
  lat: number;
  lon: number;
  altM: number;
  signalQuality: number;
  gpsFalse: boolean;
  signalRed: boolean;
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
