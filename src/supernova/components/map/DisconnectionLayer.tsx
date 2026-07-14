import L from 'leaflet';
import { useEffect, useMemo, useRef } from 'react';
import { useSupernovaStore } from '../../features/aircraft/store';
import { computeDisconnectionEvents } from '../../../lib/analysis/disconnections';
import { supernovaFieldByKey } from '../../lib/analysis/fields';
import { formatTimestamp } from '../../../lib/geo/time';

type Props = { map: L.Map; aircraftId: string };

/**
 * Red dot markers for this entity's disconnections, per the shared rule (parameter +
 * comparison + threshold). Static overlay — shows every disconnection across the
 * whole recording regardless of the current playback position, gated only by the
 * global "show disconnections" toggle and this entity's own visibility checkbox.
 */
export function DisconnectionLayer({ map, aircraftId }: Props) {
  const groupRef = useRef<L.LayerGroup | null>(null);

  const aircraft = useSupernovaStore((s) => s.aircraft[aircraftId]);
  const visible = useSupernovaStore((s) => s.visible[aircraftId] !== false);
  const showDisconnections = useSupernovaStore((s) => s.showDisconnections);
  const fieldKey = useSupernovaStore((s) => s.disconnectFieldKey);
  const comparison = useSupernovaStore((s) => s.disconnectComparison);
  const threshold = useSupernovaStore((s) => s.disconnectThreshold);

  useEffect(() => {
    const group = L.layerGroup();
    group.addTo(map);
    groupRef.current = group;
    return () => {
      group.remove();
      groupRef.current = null;
    };
  }, [map]);

  const events = useMemo(() => {
    if (!aircraft) return [];
    const field = supernovaFieldByKey(fieldKey);
    if (!field) return [];
    const values = field.get(aircraft);
    return computeDisconnectionEvents(
      values, aircraft.raw.lat, aircraft.raw.lon, aircraft.raw.timeSec, comparison, threshold,
    );
  }, [aircraft, fieldKey, comparison, threshold]);

  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!aircraft || !visible || !showDisconnections) return;

    const field = supernovaFieldByKey(fieldKey);
    const unit = field?.unit ?? '';
    const label = field?.label ?? fieldKey;

    for (const ev of events) {
      const marker = L.circleMarker([ev.lat, ev.lon], {
        radius: 5,
        weight: 1.5,
        color: '#ffffff',
        fillColor: '#e74c3c',
        fillOpacity: 0.95,
      });
      marker.bindTooltip(
        `<div>` +
        `<strong>${aircraft.label}</strong><br/>` +
        `${ev.lat.toFixed(5)}°, ${ev.lon.toFixed(5)}°<br/>` +
        `${formatTimestamp(ev.timeSec)}<br/>` +
        `${label}: ${ev.value.toFixed(2)}${unit ? ' ' + unit : ''}` +
        `</div>`,
        { direction: 'top', sticky: true },
      );
      marker.addTo(group);
    }
  }, [events, aircraft, visible, showDisconnections, fieldKey]);

  return null;
}
