import { useEffect, useState } from 'react';
import { MapCanvas } from '../components/map/MapCanvas';
import { AircraftHoverDialog } from '../components/dialog/AircraftHoverDialog';
import { PlaybackToolbar } from '../features/simulation/PlaybackToolbar';
import { TopStrip } from '../features/upload/TopStrip';
import { startAircraftPlaybackLoop, useAircraftStore } from '../features/aircraft/store';
import { AnalysisPanel } from '../components/analysis/AnalysisPanel';
import { useAnalysisStore } from '../features/analysis/store';
import { SatcomMlRunner } from '../features/analysis/useMlInsights';
import { SatcomPlatformScreen } from '../features/platform/SatcomPlatformScreen';
import type { SatcomPlatform } from '../lib/satcomPlatforms';
import { setSatcomColumnPlatform } from '../lib/satcomColumnNames';

type Props = {
  onBack?: () => void;
};

export default function SatelliteCommsApp({ onBack }: Props) {
  // The platform decides how files are read (one aircraft per file, or many
  // told apart by tail id). Until one is chosen, the entry screen is shown.
  const [platform, setPlatform] = useState<SatcomPlatform | null>(null);
  const [initialFiles, setInitialFiles] = useState<File[]>([]);

  // Leaving the module puts the built-in names back for anything shared.
  useEffect(() => () => setSatcomColumnPlatform(null), []);

  useEffect(() => {
    // Install a single requestAnimationFrame driver that advances every flight's
    // own independent playback clock.
    const stop = startAircraftPlaybackLoop();
    return stop;
  }, []);

  useEffect(() => {
    // Global Esc handler to close the analysis modal. Kept here (not inside the
    // panel) so the listener is installed exactly once regardless of remounts.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && useAnalysisStore.getState().open) {
        useAnalysisStore.getState().setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!platform) {
    return (
      <SatcomPlatformScreen
        onBack={onBack}
        onStart={(p, files) => { setSatcomColumnPlatform(p.id); setPlatform(p); setInitialFiles(files); }}
      />
    );
  }

  return (
    <div className="app-root">
      <TopStrip
        onBack={() => {
          // Flights of one platform are never mixed with another's.
          useAircraftStore.getState().clearAll();
          useAnalysisStore.getState().setOpen(false);
          setSatcomColumnPlatform(null);
          setPlatform(null);
          setInitialFiles([]);
        }}
        platform={platform}
        initialFiles={initialFiles}
      />
      <div className="workspace">
        <MapCanvas />
        <AircraftHoverDialog />
      </div>
      <PlaybackToolbar />
      <AnalysisPanel />
      <SatcomMlRunner />
    </div>
  );
}
