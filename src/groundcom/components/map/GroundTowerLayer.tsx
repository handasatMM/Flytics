import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { useGroundComStore } from '../../features/aircraft/store';

type Props = { map: L.Map };

/** Broadcast-tower icon, styled after Landing.tsx's IconTower for visual
 * consistency between the module's landing tile and its own map markers. */
function towerSvg(): string {
  return `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#f1f5f9" stroke-width="1.8"
      stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg"
      style="filter:drop-shadow(0 1px 2px rgba(0,0,0,0.7))">
    <circle cx="12" cy="12" r="11" fill="#0f1620" stroke="#334155" stroke-width="1" />
    <path d="M12 6v12" />
    <path d="M9.5 18h5" />
    <path d="M10.3 9.6a2.4 2.4 0 0 1 3.4 0" />
    <path d="M8.9 8.2a4.6 4.6 0 0 1 6.2 0" />
  </svg>`;
}

/**
 * One static marker per admin-configured ground tower — real lat/lon (the
 * map is a true geographic projection, unlike the 3D preview), a permanent
 * name label, no rAF loop needed since towers don't move. Shown at all
 * times per product decision, independent of any loaded flight.
 */
export function GroundTowerLayer({ map }: Props) {
  const groupRef = useRef<L.LayerGroup | null>(null);
  const towers = useGroundComStore((s) => s.towers);

  useEffect(() => {
    const group = L.layerGroup().addTo(map);
    groupRef.current = group;
    return () => {
      group.remove();
      groupRef.current = null;
    };
  }, [map]);

  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    group.clearLayers();

    for (const tower of towers) {
      const icon = L.divIcon({
        className: 'ground-tower-icon',
        html: towerSvg(),
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      const marker = L.marker([tower.lat, tower.lon], { icon, interactive: false, keyboard: false });
      marker.bindTooltip(tower.name, {
        permanent: true, direction: 'top', offset: [0, -14], className: 'ground-tower-label',
      });
      marker.addTo(group);
    }
  }, [towers]);

  return null;
}
