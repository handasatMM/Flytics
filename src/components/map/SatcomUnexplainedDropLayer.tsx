import type L from 'leaflet';
import { useAircraftStore } from '../../features/aircraft/store';
import { useAnalysisStore } from '../../features/analysis/store';
import { useSatcomMlStore } from '../../features/analysis/useMlInsights';
import { fieldByKey } from '../../lib/analysis/fields';
import { UnexplainedDropLayer } from './UnexplainedDropLayer';

/** Satcom's unexplained drops on the map (amber rings), from the module's shared model result. */
export function SatcomUnexplainedDropLayer({ map }: { map: L.Map }) {
  const events = useSatcomMlStore((s) => s.events);
  const signalKey = useSatcomMlStore((s) => s.signalKey);
  const show = useAircraftStore((s) => s.showUnexplainedDrops);
  const visible = useAircraftStore((s) => s.visible);
  const fallbackSignal = useAnalysisStore((s) => s.signal);
  const field = fieldByKey(signalKey || fallbackSignal);
  return (
    <UnexplainedDropLayer
      map={map}
      events={events}
      show={show}
      visible={visible}
      signalLabel={field?.label ?? signalKey}
      unit={field?.unit ?? ''}
      higherIsBetter
    />
  );
}
