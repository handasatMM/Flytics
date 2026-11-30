import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { useAircraftStore, getAircraftWindowBounds } from '../../features/aircraft/store';
import { findIndexAtOrBefore } from '../../lib/math/interpolate';
import { gapBreaks } from '../../features/simulation/dataGaps';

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
        const breaks = gapBreaks(a.raw.timeSec);
        const n = a.raw.timeSec.length;
        past.setLatLngs(decimate(a.raw.lat, a.raw.lon, breaks, 0, cutIdx < 0 ? 0 : cutIdx, n));
        // Future preview: downsample more aggressively (performance; PRD §11).
        if (cutIdx >= 0 && cutIdx < n - 1) {
          future.setLatLngs(decimate(a.raw.lat, a.raw.lon, breaks, cutIdx, n - 1, n, 4));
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
 * Lightweight stride-based decimation of rows `from`..`upto`. For a 400 MB
 * file with ~4M rows at 1 Hz, rendering every single vertex in Leaflet would
 * be ~100 MB of DOM overhead, so at most ~5000 points are drawn (`n` rows in
 * all). The result is one line per stretch of data: nothing is drawn across
 * a gap (see dataGaps.ts), and each stretch keeps its own first and last row.
 */
function decimate(
  lat: Float64Array, lon: Float64Array, breaks: Int32Array,
  from: number, upto: number, n: number, extraStride = 1,
): L.LatLngExpression[][] {
  if (upto - from < 1) return [];
  const stride = Math.max(1, Math.ceil(n / 5000)) * extraStride;
  const lines: [number, number][][] = [];
  const add = (line: [number, number][], i: number) => {
    if (Number.isFinite(lat[i]) && Number.isFinite(lon[i])) line.push([lat[i], lon[i]]);
  };
  // The stretch `from` sits in, then every later one up to `upto`.
  let b = 0;
  while (b < breaks.length && breaks[b] <= from) b++;
  let start = from;
  while (start <= upto) {
    const end = Math.min(upto, (b < breaks.length ? breaks[b] : n) - 1);
    const line: [number, number][] = [];
    for (let i = start; i < end; i += stride) add(line, i);
    add(line, end);
    if (line.length >= 2) lines.push(line);
    start = end + 1;
    b++;
  }
  return lines as L.LatLngExpression[][];
}
