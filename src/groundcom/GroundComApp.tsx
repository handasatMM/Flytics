import { useEffect } from 'react';
import { MapCanvas } from './components/map/MapCanvas';
import { AircraftHoverDialog } from './components/dialog/AircraftHoverDialog';
import { PlaybackToolbar } from './features/simulation/PlaybackToolbar';
import { TopStrip } from './features/upload/TopStrip';
import { AnalysisPanel } from './components/analysis/AnalysisPanel';
import { useGroundComAnalysisStore } from './features/analysis/store';
import { startAircraftPlaybackLoop, useGroundComStore } from './features/aircraft/store';
import { fetchTowers } from '../lib/towersApi';

type Props = {
  onBack?: () => void;
};

/**
 * Ground-station comms module — the same functionality as SatelliteCommsApp
 * (map + 3D aircraft model + playback + full Analysis panel), forked for a
 * different telemetry schema (aircraft-to-ground-tower link data) plus
 * admin-configured towers.
 */
export default function GroundComApp({ onBack }: Props) {
  useEffect(() => {
    const stop = startAircraftPlaybackLoop();
    return stop;
  }, []);

  // Towers are admin-configured once and shown at all times, independent of
  // any loaded flight — fetched here rather than lazily so the map has them
  // as soon as it mounts.
  useEffect(() => {
    fetchTowers()
      .then((saved) => useGroundComStore.getState().setTowers(saved.towers))
      .catch(() => {
        // The map still works with zero towers if the fetch fails — same
        // fail-soft handling as every other admin-configured fetch in this app.
      });
  }, []);

  // Global Esc handler to close the analysis modal — installed here (not
  // inside the panel) so the listener exists exactly once regardless of
  // remounts, same as the base app's SatelliteCommsApp.tsx.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && useGroundComAnalysisStore.getState().open) {
        useGroundComAnalysisStore.getState().setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app-root">
      <TopStrip onBack={onBack} />
      <div className="workspace">
        <MapCanvas />
        <AircraftHoverDialog />
      </div>
      <PlaybackToolbar />
      <AnalysisPanel />
    </div>
  );
}
