import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { useAircraftStore, getAircraftWindowBounds } from '../../features/aircraft/store';
import { lerpPosition, sampleAngle, sampleScalar } from '../../lib/math/interpolate';
import { MAX_INTERP_GAP_SEC } from '../../features/simulation/dataGaps';

type Props = {
  map: L.Map;
  aircraftId: string;
};

/**
 * Renders a single aircraft as a rotated plane icon (divIcon + inline SVG).
 * Position updates are driven by requestAnimationFrame reading the sim clock
 * imperatively — this avoids a 60Hz React re-render.
 */
export function AircraftLayer({ map, aircraftId }: Props) {
  const markerRef = useRef<L.Marker | null>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const icon = L.divIcon({
      className: 'aircraft-icon',
      html: '',
      iconSize: [40, 40],
      iconAnchor: [20, 20],
    });
    const marker = L.marker([0, 0], { icon, interactive: true, keyboard: false });
    marker.addTo(map);
    markerRef.current = marker;

    // Attach hover/click handlers once.
    marker.on('mouseover', () => useAircraftStore.getState().hover(aircraftId));
    marker.on('mouseout', () => useAircraftStore.getState().hover(null));
    marker.on('click', () => {
      const store = useAircraftStore.getState();
      const { selectedId, dialogPinned, dialogCollapsed } = store;
      // Pinned + same aircraft: toggle collapsed panel (full ↔ header-only).
      if (dialogPinned && selectedId === aircraftId) {
        store.setDialogCollapsed(!dialogCollapsed);
        return;
      }
      store.select(aircraftId);
      store.setDialogPinned(true);
      store.setDialogCollapsed(false);
    });

    const tick = () => {
      const acStore = useAircraftStore.getState();
      const a = acStore.aircraft[aircraftId];
      const visible = acStore.visible[aircraftId] !== false;
      if (!a || !visible) {
        if (marker.getElement()) marker.getElement()!.style.display = 'none';
      } else {
        const el = marker.getElement();
        if (el) el.style.display = '';
        const t0 = a.raw.timeSec[0];
        const t1 = a.raw.timeSec[a.raw.timeSec.length - 1];
        // This flight's own independent playback position — decoupled from every other
        // loaded flight (its own play/pause/speed/scrub, or a chart click).
        const elapsed = acStore.playbackSec[aircraftId] ?? 0;
        const t = t0 + elapsed;
        // Hide outside this flight's own time filter (defaults to its full duration).
        const [wStart, wEnd] = getAircraftWindowBounds(aircraftId, t1 - t0);
        if (elapsed < wStart || elapsed > wEnd) {
          if (el) el.style.display = 'none';
        } else {
          const { i, alpha } = lerpPosition(a.raw.timeSec, t, MAX_INTERP_GAP_SEC);
          const lat = sampleScalar(a.raw.lat, i, alpha);
          const lon = sampleScalar(a.raw.lon, i, alpha);
          if (Number.isFinite(lat) && Number.isFinite(lon)) {
            const heading = sampleAngle(a.raw.heading, i, alpha);
            const roll = sampleScalar(a.raw.roll, i, alpha);
            try {
              marker.setLatLng([lat, lon]);
            } catch {
              if (el) el.style.display = 'none';
            }
            const inner = el?.querySelector('svg') as SVGElement | null;
            if (inner) {
              inner.style.transform = `rotate(${heading}deg) skewX(${roll / 6}deg)`;
            } else if (el) {
              el.innerHTML = aircraftSvg(a.color);
            }
          } else if (el) {
            el.style.display = 'none';
          }
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafRef.current);
      marker.remove();
      markerRef.current = null;
    };
  }, [map, aircraftId]);

  return null;
}

function aircraftSvg(color: string) {
  // Simple top-down plane silhouette; points up (north) before rotation.
  return `<svg width="40" height="40" viewBox="-20 -20 40 40" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 1px 2px rgba(0,0,0,0.6))">
    <path d="M0,-15 L3,-5 L15,1 L15,4 L3,2 L2,10 L6,12 L6,14 L0,13 L-6,14 L-6,12 L-2,10 L-3,2 L-15,4 L-15,1 L-3,-5 Z"
      fill="${color}" stroke="#0b1016" stroke-width="1" stroke-linejoin="round" />
  </svg>`;
}
