import { useState } from 'react';
import { useFlightDebriefStore } from './features/aircraft/store';
import { FlightSearchScreen } from './components/search/FlightSearchScreen';
import { FlightDebriefView } from './components/debrief/FlightDebriefView';

type Props = {
  onBack: () => void;
};

export default function FlightDebriefApp({ onBack }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const flight = useFlightDebriefStore((s) => (selectedId ? s.flights[selectedId] : null));

  if (selectedId && flight) {
    return <FlightDebriefView flight={flight} onBack={() => setSelectedId(null)} />;
  }
  return <FlightSearchScreen onSelectFlight={setSelectedId} onBack={onBack} />;
}
