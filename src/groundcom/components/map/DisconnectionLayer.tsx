import L from 'leaflet';
import { useEffect, useMemo, useRef } from 'react';
import { useGroundComStore } from '../../features/aircraft/store';
import { computeDisconnectionEvents } from '../../../lib/analysis/disconnections';
import { fieldByKey } from '../../lib/analysis/fields';
import { formatTimestamp } from '../../../lib/geo/time';

type Props = { map: L.Map; aircraftId: string };

/** Red dot markers for this flight's ground-link disconnections, per the
 * shared rule (parameter + comparison + threshold) in the store. Forked from
 * the base app's DisconnectionLayer.tsx against this module's own field
 * catalog (lib/analysis/fields.ts) and store. */
export function DisconnectionLayer({ map, aircraftId }: Props) {
  const groupRef = useRef<L.LayerGroup | null>(null);

  const aircraft = useGroundComStore((s) => s.aircraft[aircraftId]);
  const visible = useGroundComStore((s) => s.visible[aircraftId] !== false);
  const showDisconnections = useGroundComStore((s) => s.showDisconnections);
  const fieldKey = useGroundComStore((s) => s.disconnectFieldKey);
  const comparison = useGroundComStore((s) => s.disconnectComparison);
  const threshold = useGroundComStore((s) => s.disconnectThreshold);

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
    const field = fieldByKey(fieldKey);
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

    const field = fieldByKey(fieldKey);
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
