import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { useSupernovaStore } from '../../features/aircraft/store';
import { useObstructionClusters } from '../../features/analysis/useObstructionClusters';

type Props = { map: L.Map };

/**
 * Orange cluster circles for recurring obstruction "problem zones" across
 * every currently-visible entity — the fleet-wide counterpart to the
 * per-entity red dots in DisconnectionLayer.tsx. Rendered once for the whole
 * map (not once per entity), since clustering is inherently cross-entity.
 */
export function ObstructionClusterLayer({ map }: Props) {
  const groupRef = useRef<L.LayerGroup | null>(null);

  const enabled = useSupernovaStore((s) => s.showObstructionClusters);
  const epsMeters = useSupernovaStore((s) => s.obstructionClusterEpsMeters);
  const minSamples = useSupernovaStore((s) => s.obstructionClusterMinSamples);
  const state = useObstructionClusters(enabled, epsMeters, minSamples);

  useEffect(() => {
    const group = L.layerGroup();
    group.addTo(map);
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
    if (!enabled || state.status !== 'ready') return;

    for (const cluster of state.clusters) {
      // Radius reflects point count (not real-world meters) so small clusters
      // stay legible at any zoom level, rather than shrinking to invisibility.
      const radiusPx = Math.min(60, 10 + Math.sqrt(cluster.pointCount) * 4);
      const marker = L.circleMarker([cluster.centerLat, cluster.centerLon], {
        radius: radiusPx,
        weight: 2,
        color: '#ffffff',
        fillColor: '#f39c12',
        fillOpacity: 0.3,
      });
      marker.bindTooltip(
        `<div>` +
        `<strong>Obstruction cluster</strong><br/>` +
        `${cluster.centerLat.toFixed(5)}°, ${cluster.centerLon.toFixed(5)}°<br/>` +
        `${cluster.pointCount} events · ~${Math.round(cluster.radiusMeters)}m radius` +
        (cluster.meanSeverity != null ? `<br/>mean severity ${cluster.meanSeverity.toFixed(2)}` : '') +
        `</div>`,
        { direction: 'top', sticky: true },
      );
      marker.addTo(group);
    }
  }, [state, enabled]);

  return null;
}
