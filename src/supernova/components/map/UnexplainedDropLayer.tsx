import type L from 'leaflet';
import { useSupernovaStore } from '../../features/aircraft/store';
import { SUPERNOVA_SIGNALS, useSupernovaMlStore, type SupernovaMlSignal } from '../../features/analysis/useMlInsights';
import { useSupernovaAnalysisStore } from '../../features/analysis/store';
import { UnexplainedDropLayer } from '../../../components/map/UnexplainedDropLayer';

/** Supernova's unexplained drops on the map (amber rings), from the module's shared model result. */
export function SupernovaUnexplainedDropLayer({ map }: { map: L.Map }) {
  const events = useSupernovaMlStore((s) => s.events);
  const signalKey = useSupernovaMlStore((s) => s.signalKey);
  const fallbackSignal = useSupernovaAnalysisStore((s) => s.signal);
  const show = useSupernovaStore((s) => s.showUnexplainedDrops);
  const visible = useSupernovaStore((s) => s.visible);
  const info = SUPERNOVA_SIGNALS[(signalKey || fallbackSignal) as SupernovaMlSignal] ?? SUPERNOVA_SIGNALS.signalQuality;
  return (
    <UnexplainedDropLayer
      map={map}
      events={events}
      show={show}
      visible={visible}
      signalLabel={info.label}
      unit={info.unit}
      higherIsBetter={info.higherIsBetter}
    />
  );
}
