import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { useGroundComStore, getAircraftWindowBounds } from '../../features/aircraft/store';
import { lerpPosition, sampleScalar } from '../../../lib/math/interpolate';
import { resolveActiveTower } from '../../lib/towerLink';

type Props = { map: L.Map };

/**
 * Draws a line from the selected aircraft to whichever tower its current
 * GndStationCmd value resolves to, re-resolved every frame through playback
 * (same live-lookup pattern as the base app's SatelliteLineLayer reading
 * `store.satellite` every tick) — as GndStationCmd changes, the line jumps to
 * the newly active tower.
 *
 * Unlike the satellite line (which has no real position, only a direction),
 * the tower's lat/lon is real, so this connects two true geographic points
 * directly — no ENU projection or fixed draw-distance hack needed here (that
 * machinery is reserved for the 3D preview, where the scene isn't to scale).
 */
export function GroundLinkLineLayer({ map }: Props) {
  const lineRef = useRef<L.Polyline | null>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const line = L.polyline([], {
      color: '#ffd166', weight: 2, opacity: 0.7, dashArray: '2 4', interactive: false,
    });
    line.addTo(map);
    lineRef.current = line;

    const tick = () => {
      const acStore = useGroundComStore.getState();
      const id = acStore.selectedId;
      const a = id ? acStore.aircraft[id] : null;
      if (!a) {
        line.setLatLngs([]);
      } else {
        const t0 = a.raw.timeSec[0];
        const t1 = a.raw.timeSec[a.raw.timeSec.length - 1];
        const elapsed = acStore.playbackSec[id!] ?? 0;
        const t = t0 + elapsed;
        const [wStart, wEnd] = getAircraftWindowBounds(id!, t1 - t0);
        if (elapsed < wStart || elapsed > wEnd) {
          line.setLatLngs([]);
        } else {
          const { i, alpha } = lerpPosition(a.raw.timeSec, t);
          const lat = sampleScalar(a.raw.lat, i, alpha);
          const lon = sampleScalar(a.raw.lon, i, alpha);
          const tower = resolveActiveTower(acStore.towers, a.raw.gndStationCmd[i]);
          if (!Number.isFinite(lat) || !Number.isFinite(lon) || !tower) {
            line.setLatLngs([]);
          } else {
            try {
              line.setLatLngs([[lat, lon], [tower.lat, tower.lon]]);
            } catch {
              line.setLatLngs([]);
            }
          }
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafRef.current);
      line.remove();
    };
  }, [map]);

  return null;
}
