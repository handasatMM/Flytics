import { useState } from 'react';
import { useFlightDebriefStore } from './features/aircraft/store';
import { FlightSearchScreen } from './components/search/FlightSearchScreen';
import { UploadStatusScreen } from './components/search/UploadStatusScreen';
import { FlightDebriefView } from './components/debrief/FlightDebriefView';

type Props = {
  onBack: () => void;
};

type ViewState =
  | { kind: 'search' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'debrief'; flightId: string };

export default function FlightDebriefApp({ onBack }: Props) {
  const [view, setView] = useState<ViewState>({ kind: 'search' });
  const flight = useFlightDebriefStore((s) => (view.kind === 'debrief' ? s.flights[view.flightId] : null));

  const backToSearch = () => setView({ kind: 'search' });

  if (view.kind === 'loading') {
    return <UploadStatusScreen variant="loading" />;
  }
  if (view.kind === 'error') {
    return <UploadStatusScreen variant="error" message={view.message} onBack={backToSearch} />;
  }
  if (view.kind === 'debrief' && flight) {
    return <FlightDebriefView flight={flight} onBack={backToSearch} />;
  }
  return (
    <FlightSearchScreen
      onSelectFlight={(id) => setView({ kind: 'debrief', flightId: id })}
      onBack={onBack}
      onUploadStart={() => setView({ kind: 'loading' })}
      onUploadSuccess={(ids) => setView({ kind: 'debrief', flightId: ids[0] })}
      onUploadError={(message) => setView({ kind: 'error', message })}
    />
  );
}
