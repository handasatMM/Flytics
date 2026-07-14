import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { useAircraftStore, getAircraftWindowBounds } from '../../features/aircraft/store';
import { findIndexAtOrBefore } from '../../lib/math/interpolate';

type Props = { map: L.Map; aircraftId: string };

/**
 * Draws the polyline path for a single aircraft.
 * - Past portion rendered at full opacity.
 * - Future portion as a faint preview (PRD §5.2: "may optionally be shown
 *   as a faint preview only when derived directly from the loaded rows").
 *
 * Uses viewport culling and simple decimation for display — raw data untouched.
 */
export function TrajectoryLayer({ map, aircraftId }: Props) {
  const pastRef = useRef<L.Polyline | null>(null);
  const futureRef = useRef<L.Polyline | null>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const past = L.polyline([], { color: '#ffffff', weight: 3, opacity: 0.9, interactive: false });
    const future = L.polyline([], { color: '#ffffff', weight: 2, opacity: 0.25, dashArray: '4 4', interactive: false });
    past.addTo(map);
    future.addTo(map);
    pastRef.current = past;
    futureRef.current = future;

    const tick = () => {
      const acStore = useAircraftStore.getState();
      const a = acStore.aircraft[aircraftId];
      const visible = acStore.visible[aircraftId] !== false;
      const t0 = a?.raw.timeSec[0] ?? 0;
      const t1 = a?.raw.timeSec[a.raw.timeSec.length - 1] ?? 0;
      const [wStart, wEnd] = a ? getAircraftWindowBounds(aircraftId, t1 - t0) : [0, 0];
      // This flight's own independent playback position — decoupled from every other
      // loaded flight (its own play/pause/speed/scrub, or a chart click).
      const elapsed = acStore.playbackSec[aircraftId] ?? 0;
      if (!a || !visible || elapsed < wStart || elapsed > wEnd) {
        past.setLatLngs([]);
        future.setLatLngs([]);
      } else {
        past.setStyle({ color: a.color });
        future.setStyle({ color: a.color });
        const cutIdx = findIndexAtOrBefore(a.raw.timeSec, t0 + elapsed);
        const latLngs = decimate(a.raw.lat, a.raw.lon, cutIdx < 0 ? 0 : cutIdx);
        past.setLatLngs(latLngs);
        // Future preview: downsample more aggressively (performance; PRD §11).
        if (cutIdx >= 0 && cutIdx < a.raw.timeSec.length - 1) {
          const f = decimate(a.raw.lat, a.raw.lon, cutIdx, a.raw.timeSec.length - 1, 4);
          future.setLatLngs(f);
        } else {
          future.setLatLngs([]);
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafRef.current);
      past.remove();
      future.remove();
    };
  }, [map, aircraftId]);

  return null;
}

/**
 * Lightweight stride-based decimation. For a 400 MB file with ~4M rows at 1 Hz,
 * rendering every single vertex in Leaflet would be ~100 MB of DOM overhead.
 * Stride is chosen so we draw at most ~5000 points in the past trail.
 */
function decimate(
  lat: Float64Array, lon: Float64Array,
  upto: number, end: number = upto, extraStride = 1,
): L.LatLngExpression[] {
  if (upto < 1) return [];
  const target = 5000;
  const span = Math.max(1, end - 0);
  const stride = Math.max(1, Math.ceil(span / target)) * extraStride;
  const out: [number, number][] = [];
  for (let i = 0; i <= upto; i += stride) {
    if (Number.isFinite(lat[i]) && Number.isFinite(lon[i])) out.push([lat[i], lon[i]]);
  }
  // Always include the endpoint for visual continuity.
  if (upto >= 0 && Number.isFinite(lat[upto]) && Number.isFinite(lon[upto])) {
    const last = out[out.length - 1];
    if (!last || last[0] !== lat[upto]) out.push([lat[upto], lon[upto]]);
  }
  return out as L.LatLngExpression[];
}
