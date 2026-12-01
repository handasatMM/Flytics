import { useEffect } from 'react';
import { MapCanvas } from './components/map/MapCanvas';
import { EntityHoverDialog } from './components/dialog/EntityHoverDialog';
import { PlaybackToolbar } from './features/simulation/PlaybackToolbar';
import { TopStrip } from './features/upload/TopStrip';
import { AnalysisPanel } from './components/analysis/AnalysisPanel';
import { SupernovaMlRunner } from './features/analysis/useMlInsights';
import { startSupernovaPlaybackLoop } from './features/aircraft/store';

type Props = {
  onBack?: () => void;
};

export default function SupernovaApp({ onBack }: Props) {
  useEffect(() => {
    const stop = startSupernovaPlaybackLoop();
    return stop;
  }, []);

  return (
    <div className="app-root">
      <TopStrip onBack={onBack} />
      <div className="workspace">
        <MapCanvas />
        <EntityHoverDialog />
      </div>
      <PlaybackToolbar />
      <AnalysisPanel />
      <SupernovaMlRunner />
    </div>
  );
}
