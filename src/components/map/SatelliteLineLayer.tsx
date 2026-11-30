import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { useAircraftStore, getAircraftWindowBounds } from '../../features/aircraft/store';
import { lerpPosition, sampleAngle, sampleScalar } from '../../lib/math/interpolate';
import { MAX_INTERP_GAP_SEC } from '../../features/simulation/dataGaps';
import { geoLinkUnitEnu } from '../../lib/math/satellite';
import { vec3 } from 'gl-matrix';

type Props = { map: L.Map };

/**
 * Projects the satellite direction onto the map as a short line from the selected
 * aircraft. Deliberately short so it hints at geometry without overwhelming the
 * map (PRD §8.1). Hidden when the aircraft is not selected.
 */
export function SatelliteLineLayer({ map }: Props) {
  const lineRef = useRef<L.Polyline | null>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const line = L.polyline([], {
      color: '#ffd166', weight: 2, opacity: 0.7, dashArray: '2 4', interactive: false,
    });
    line.addTo(map);
    lineRef.current = line;

    const tick = () => {
      const acStore = useAircraftStore.getState();
      const id = acStore.selectedId;
      const a = id ? acStore.aircraft[id] : null;
      if (!a) {
        line.setLatLngs([]);
      } else {
        const t0 = a.raw.timeSec[0];
        const t1 = a.raw.timeSec[a.raw.timeSec.length - 1];
        // This flight's own independent playback position — decoupled from every other
        // loaded flight (its own play/pause/speed/scrub, or a chart click).
        const elapsed = acStore.playbackSec[id!] ?? 0;
        const t = t0 + elapsed;
        // Hide outside this flight's own time filter (defaults to its full duration).
        const [wStart, wEnd] = getAircraftWindowBounds(id!, t1 - t0);
        if (elapsed < wStart || elapsed > wEnd) {
          line.setLatLngs([]);
        } else {
          const { i, alpha } = lerpPosition(a.raw.timeSec, t, MAX_INTERP_GAP_SEC);
          const lat = sampleScalar(a.raw.lat, i, alpha);
          const lon = sampleScalar(a.raw.lon, i, alpha);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
            line.setLatLngs([]);
          } else {
            const altKm = (sampleScalar(a.derived.selectedAltFt, i, alpha) || 0) * 0.0003048;
            const v = vec3.create();
            geoLinkUnitEnu(lat, lon, altKm, acStore.satellite, v);
            const metersPerDegLat = 111132.92;
            const metersPerDegLon = 111412.84 * Math.cos(lat * Math.PI / 180);
            const DRAW_M = 150_000;
            const dN = v[1] * DRAW_M;
            const dE = v[0] * DRAW_M;
            const latEnd = lat + dN / metersPerDegLat;
            const lonEnd = lon + dE / metersPerDegLon;
            if (Number.isFinite(latEnd) && Number.isFinite(lonEnd)) {
              try {
                line.setLatLngs([[lat, lon], [latEnd, lonEnd]]);
              } catch {
                line.setLatLngs([]);
              }
            } else {
              line.setLatLngs([]);
            }
            line.setStyle({ color: '#ffd166' });
            const up = v[2];
            const pathEl = (line as any)._path as SVGPathElement | undefined;
            const hideBelowHorizon = acStore.satellite.linkTarget === 'orbit' && up <= 0;
            if (pathEl) pathEl.style.display = hideBelowHorizon ? 'none' : '';
            void sampleAngle(a.raw.heading, i, alpha);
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
