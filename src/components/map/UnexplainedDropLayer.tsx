import L from 'leaflet';
import { useEffect, useRef } from 'react';
import type { MlDropEvent } from '../../lib/ml/store';
import { formatTimestamp } from '../../lib/geo/time';

type Props = {
  map: L.Map;
  events: MlDropEvent[];
  show: boolean;
  /** Per-aircraft visibility (the legend checkboxes). */
  visible: Record<string, boolean>;
  signalLabel: string;
  unit: string;
  higherIsBetter: boolean;
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/**
 * Amber rings for the model's unexplained drops, shared by satcom and
 * supernova. They sit beside the red rule-based disconnection dots: a red dot
 * with no ring is a drop the model expected (e.g. a steep turn), and a ring is
 * one it didn't. A static overlay, like DisconnectionLayer.tsx: every event
 * across the flight, gated by the global toggle and each aircraft's visibility.
 */
export function UnexplainedDropLayer({ map, events, show, visible, signalLabel, unit, higherIsBetter }: Props) {
  const groupRef = useRef<L.LayerGroup | null>(null);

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
    if (!show) return;
    const u = unit ? ' ' + unit : '';
    for (const ev of events) {
      if (visible[ev.aircraftId] === false || !Number.isFinite(ev.lat) || !Number.isFinite(ev.lon)) continue;
      const marker = L.circleMarker([ev.lat, ev.lon], {
        radius: 8,
        weight: 3,
        color: '#f59e0b',
        fillColor: '#111827',
        fillOpacity: 0.85,
      });
      const span = Math.max(0, ev.endSec - ev.startSec);
      marker.bindTooltip(
        `<div>` +
        `<strong>Unexplained drop</strong> · ${esc(ev.aircraftLabel)}<br/>` +
        `${formatTimestamp(ev.startSec)} · ${span < 90 ? Math.round(span) + ' s' : (span / 60).toFixed(1) + ' min'}<br/>` +
        `${esc(signalLabel)}: ${ev.actual.toFixed(1)}${u} vs ${ev.expected.toFixed(1)}${u} expected<br/>` +
        `${ev.shortfall.toFixed(1)}${u} ${higherIsBetter ? 'short' : 'over'}, not explained by flight dynamics` +
        `</div>`,
        { direction: 'top', sticky: true },
      );
      marker.addTo(group);
    }
  }, [events, show, visible, signalLabel, unit, higherIsBetter]);

  return null;
}
