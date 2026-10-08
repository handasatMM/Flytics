import { useEffect, useState } from 'react';
import { useFlightDebriefStore } from './features/aircraft/store';
import { FlightSearchScreen } from './components/search/FlightSearchScreen';
import { UploadStatusScreen, type LoadSource } from './components/search/UploadStatusScreen';
import { FlightDebriefView } from './components/debrief/FlightDebriefView';
import { resetPdfExportCaches } from './lib/pdfExport';
import type { FlightSearchRow } from './lib/apiTypes';
import type { PlatformType } from './lib/types';
import { DictionaryPage } from './components/mapping/DictionaryPage';
import { useAuth } from '../lib/auth';

type Props = {
  onBack: () => void;
};

type ViewState =
  | { kind: 'search' }
  | { kind: 'loading'; source: LoadSource; loadId: string }
  | { kind: 'error'; message: string }
  | { kind: 'debrief'; flightId: string };

export default function FlightDebriefApp({ onBack }: Props) {
  // Identify the visitor on the way in, without asking them anything.
  //
  // This module is the one that behaves differently for a known person — the
  // dictionaries button appears, the admin wiring is reachable — so waiting
  // for someone to find a sign-in button means showing them a lesser version
  // of the product first and giving no clue that a better one exists. With
  // smart-card sign-in the provider can usually answer without any
  // interaction at all, so for most people this costs two invisible redirects
  // and nothing else.
  //
  // Safe to call unconditionally: it is a no-op when SSO is not configured,
  // when someone is already signed in, and after one attempt per tab — so a
  // provider that declines is asked once, not on every mount, and anonymous
  // use is never interrupted more than that.
  const { loading, trySilentSignIn } = useAuth();
  useEffect(() => {
    if (!loading) trySilentSignIn();
  }, [loading, trySilentSignIn]);

  const [view, setView] = useState<ViewState>({ kind: 'search' });
  // Layered over whatever is showing rather than being a view of its own, so
  // closing the dictionaries puts you back exactly where you opened them -
  // including mid-flight, with the flight still loaded.
  const [dictionaryOpen, setDictionaryOpen] = useState(false);
  const flight = useFlightDebriefStore((s) => (view.kind === 'debrief' ? s.flights[view.flightId] : null));
  const removeFlight = useFlightDebriefStore((s) => s.removeFlight);

  // Owned here rather than inside FlightSearchScreen: that screen unmounts
  // when a result is opened (the conditional render below swaps it out for
  // FlightDebriefView) and remounts fresh on the way back, which would
  // otherwise discard whatever was searched for. Keeping it here means a
  // round trip to a flight's debrief and back leaves the filters and results
  // exactly as they were.
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [platformType, setPlatformType] = useState<PlatformType | null>(null);
  const [tailNumber, setTailNumber] = useState('');
  const [rows, setRows] = useState<FlightSearchRow[] | null>(null);

  // Frees the flight's full dataset — raw columns, computed stats, everything
  // that was shipped from the backend for it — the moment it's no longer
  // being viewed. Without this, loading flight after flight over one working
  // session accumulates every one of them in the store simultaneously, even
  // though only the current one is ever on screen; this is the only place a
  // flight ever stops being viewed, since the debrief view has no other exit.
  const backToSearch = () => {
    if (view.kind === 'debrief') removeFlight(view.flightId);
    resetPdfExportCaches();
    setView({ kind: 'search' });
  };

  if (dictionaryOpen) {
    return <DictionaryPage onBack={() => setDictionaryOpen(false)} />;
  }
  if (view.kind === 'loading') {
    return <UploadStatusScreen variant="loading" source={view.source} loadId={view.loadId} />;
  }
  if (view.kind === 'error') {
    return <UploadStatusScreen variant="error" message={view.message} onBack={backToSearch} />;
  }
  if (view.kind === 'debrief' && flight) {
    return (
      <FlightDebriefView
        flight={flight}
        onBack={backToSearch}
        onOpenDictionary={() => setDictionaryOpen(true)}
      />
    );
  }
  return (
    <FlightSearchScreen
      fromDate={fromDate} setFromDate={setFromDate}
      toDate={toDate} setToDate={setToDate}
      platformType={platformType} setPlatformType={setPlatformType}
      tailNumber={tailNumber} setTailNumber={setTailNumber}
      rows={rows} setRows={setRows}
      onSelectFlight={(id) => setView({ kind: 'debrief', flightId: id })}
      onBack={onBack}
      onLoadStart={(source, loadId) => setView({ kind: 'loading', source, loadId })}
      onLoadSuccess={(ids) => setView({ kind: 'debrief', flightId: ids[0] })}
      onLoadError={(message) => setView({ kind: 'error', message })}
      onOpenDictionary={() => setDictionaryOpen(true)}
    />
  );
}
