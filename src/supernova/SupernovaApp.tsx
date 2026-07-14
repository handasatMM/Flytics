import { useEffect } from 'react';
import { MapCanvas } from './components/map/MapCanvas';
import { EntityHoverDialog } from './components/dialog/EntityHoverDialog';
import { PlaybackToolbar } from './features/simulation/PlaybackToolbar';
import { TopStrip } from './features/upload/TopStrip';
import { AnalysisPanel } from './components/analysis/AnalysisPanel';
import { startSupernovaPlaybackLoop } from './features/aircraft/store';

export default function SupernovaApp() {
  useEffect(() => {
    const stop = startSupernovaPlaybackLoop();
    return stop;
  }, []);

  return (
    <div className="app-root">
      <TopStrip />
      <div className="workspace">
        <MapCanvas />
        <EntityHoverDialog />
      </div>
      <PlaybackToolbar />
      <AnalysisPanel />
    </div>
  );
}
