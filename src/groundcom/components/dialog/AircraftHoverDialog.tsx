import { useEffect, useState } from 'react';
import { useGroundComStore } from '../../features/aircraft/store';
import { useLiveSample } from '../../features/simulation/useLiveSample';
import { TelemetryGrid } from './TelemetryGrid';
import { Tower3DPreview } from '../three/Tower3DPreview';
import { ChartsPanel } from '../charts/ChartsPanel';
import { RollImpactChart } from '../charts/RollImpactChart';
import { TurnCorrelationChart } from '../charts/TurnCorrelationChart';
import { ElevationComparisonChart } from '../charts/ElevationComparisonChart';
import { StationRibbonChart } from '../charts/StationRibbonChart';
import { AntennaSelectRibbonChart } from '../charts/AntennaSelectRibbonChart';
import { ExtrasChart } from '../charts/ExtrasChart';
import {
  formatAbsoluteTimestamp, formatSeconds, formatTimestamp, fromDatetimeLocalValue,
  isAbsoluteEpochSeconds, toDatetimeLocalValue,
} from '../../../lib/geo/time';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];

type Tab = 'pose' | 'telemetry' | 'charts' | 'correlations' | 'extras';

/** Forked from the base app's AircraftHoverDialog.tsx against this module's
 * own store/schema, with the 3D pose tab showing Tower3DPreview instead of
 * Aircraft3DPreview, and Charts/Correlations/Extras restored to match the
 * base app's full 5-tab set. */
export function AircraftHoverDialog() {
  const selectedId = useGroundComStore((s) => s.selectedId);
  const hoveredId = useGroundComStore((s) => s.hoveredId);
  const pinned = useGroundComStore((s) => s.dialogPinned);
  const collapsed = useGroundComStore((s) => s.dialogCollapsed);
  const setPinned = useGroundComStore((s) => s.setDialogPinned);
  const aircraft = useGroundComStore((s) => s.aircraft);

  const focusId = pinned ? selectedId : (hoveredId ?? selectedId);
  const focused = focusId ? aircraft[focusId] : null;

  const [tab, setTab] = useState<Tab>('telemetry');
  const sample = useLiveSample(focusId);

  if (!focused) return null;

  return (
    <div className={`dialog ${pinned ? 'pinned' : ''} ${collapsed ? 'collapsed' : ''}`}>
      <div
        className="dialog-header"
        style={{ borderColor: focused.color }}
        title={collapsed && pinned ? 'Click this aircraft on the map to expand' : undefined}
      >
        <span className="dot" style={{ background: focused.color }} />
        <span className="title">{focused.label}</span>
        <span className="meta">{focused.meta.rowCount.toLocaleString()} rows · {focused.meta.durationSec.toFixed(0)}s</span>
        <div className="spacer" />
        <button
          className={`pin ${pinned ? 'on' : ''}`}
          onClick={() => setPinned(!pinned)}
          title={pinned ? 'Unpin dialog' : 'Pin dialog'}
        >
          {pinned ? '📌' : '📍'}
        </button>
      </div>

      {!collapsed && (
        <>
          <AircraftPlaybackRow
            aircraftId={focusId!}
            durationSec={focused.meta.durationSec}
            t0={focused.raw.timeSec[0]}
          />

          <AircraftWindowRow
            aircraftId={focusId!}
            durationSec={focused.meta.durationSec}
            t0={focused.raw.timeSec[0]}
          />

          <div className="dialog-tabs">
            <TabBtn active={tab === 'pose'} onClick={() => setTab('pose')}>3D Pose</TabBtn>
            <TabBtn active={tab === 'telemetry'} onClick={() => setTab('telemetry')}>Telemetry</TabBtn>
            <TabBtn active={tab === 'charts'} onClick={() => setTab('charts')}>Charts</TabBtn>
            <TabBtn active={tab === 'correlations'} onClick={() => setTab('correlations')}>Correlations</TabBtn>
            <TabBtn active={tab === 'extras'} onClick={() => setTab('extras')}>
              Extras{Object.keys(focused.raw.extras).length > 0 ? ` (${Object.keys(focused.raw.extras).length})` : ''}
            </TabBtn>
          </div>

          <div className="dialog-body">
            {tab === 'pose' && (
              <div className="tab-pose">
                <Tower3DPreview aircraftId={focusId} />
                <TelemetryGrid sample={sample} />
              </div>
            )}

            {tab === 'telemetry' && (
              <TelemetryGrid sample={sample} />
            )}

            {tab === 'charts' && (
              <>
                <ChartsPanel aircraft={focused} />
                <div className="chart-section" style={{ marginTop: 16 }}>
                  <div className="chart-section-header">Linked ground station</div>
                  <StationRibbonChart aircraft={focused} />
                </div>
                {/* Below the rest, next to the other categorical run chart —
                    the two answer the same shape of question (what was it, and
                    from when to when) and read as a pair there. */}
                <div className="chart-section" style={{ marginTop: 16 }}>
                  <div className="chart-section-header">Selected antenna</div>
                  <AntennaSelectRibbonChart aircraft={focused} />
                </div>
              </>
            )}

            {tab === 'correlations' && (
              <div className="tab-stack">
                <RollImpactChart aircraft={focused} />
                <TurnCorrelationChart aircraft={focused} />
                <ElevationComparisonChart aircraft={focused} />
              </div>
            )}

            {tab === 'extras' && (
              <div className="tab-stack">
                <ExtrasChart aircraft={focused} />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function TabBtn({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={`tab-btn ${active ? 'active' : ''}`} onClick={onClick}>{children}</button>
  );
}

function AircraftPlaybackRow({ aircraftId, durationSec, t0 }: { aircraftId: string; durationSec: number; t0: number }) {
  const playbackSec = useGroundComStore((s) => s.playbackSec[aircraftId] ?? 0);
  const playing = useGroundComStore((s) => s.playingMap[aircraftId] ?? false);
  const speed = useGroundComStore((s) => s.speedMap[aircraftId] ?? 1);
  const windowStartSec = useGroundComStore((s) => s.windowStartSec[aircraftId] ?? 0);
  const windowEndSec = useGroundComStore((s) => s.windowEndSec[aircraftId] ?? durationSec);
  const toggleAircraftPlaying = useGroundComStore((s) => s.toggleAircraftPlaying);
  const setAircraftSpeed = useGroundComStore((s) => s.setAircraftSpeed);
  const stepAircraft = useGroundComStore((s) => s.stepAircraft);
  const setAircraftPlayback = useGroundComStore((s) => s.setAircraftPlayback);

  const hasWindow = windowEndSec > windowStartSec;
  const progress = hasWindow ? (playbackSec - windowStartSec) / (windowEndSec - windowStartSec) : 0;

  return (
    <div className="aircraft-playback-row">
      <button className="icon-btn" onClick={() => stepAircraft(aircraftId, -10)} title="Back 10s">⏪</button>
      <button className="icon-btn" onClick={() => stepAircraft(aircraftId, -1)} title="Back 1s">◀</button>
      <button
        className={`icon-btn play ${playing ? 'on' : ''}`}
        onClick={() => toggleAircraftPlaying(aircraftId)}
        title={playing ? 'Pause' : 'Play'}
      >
        {playing ? '⏸' : '▶'}
      </button>
      <button className="icon-btn" onClick={() => stepAircraft(aircraftId, 1)} title="Forward 1s">▶</button>
      <button className="icon-btn" onClick={() => stepAircraft(aircraftId, 10)} title="Forward 10s">⏩</button>

      <span className="aircraft-playback-time">{formatTimestamp(t0 + playbackSec)}</span>

      <input
        type="range"
        min={0}
        max={1000}
        step={1}
        value={Math.round(progress * 1000)}
        onChange={(e) => {
          const p = Number(e.target.value) / 1000;
          setAircraftPlayback(aircraftId, windowStartSec + p * (windowEndSec - windowStartSec));
        }}
        className="aircraft-playback-scrub"
      />

      <select
        className="speed"
        value={speed}
        onChange={(e) => setAircraftSpeed(aircraftId, Number(e.target.value))}
        title="This flight's own playback speed"
      >
        {SPEEDS.map((s) => (
          <option key={s} value={s}>{s}×</option>
        ))}
      </select>
    </div>
  );
}

function AircraftWindowRow({ aircraftId, durationSec, t0 }: { aircraftId: string; durationSec: number; t0: number }) {
  const isAbsolute = isAbsoluteEpochSeconds(t0);
  const windowStartSec = useGroundComStore((s) => s.windowStartSec[aircraftId] ?? 0);
  const windowEndSec = useGroundComStore((s) => s.windowEndSec[aircraftId] ?? durationSec);
  const setAircraftWindow = useGroundComStore((s) => s.setAircraftWindow);
  const resetAircraftWindow = useGroundComStore((s) => s.resetAircraftWindow);

  const [draftStart, setDraftStart] = useState('');
  const [draftEnd, setDraftEnd] = useState('');

  useEffect(() => {
    if (isAbsolute) {
      setDraftStart(toDatetimeLocalValue(t0 + windowStartSec));
      setDraftEnd(toDatetimeLocalValue(t0 + windowEndSec));
    } else {
      setDraftStart(String(windowStartSec));
      setDraftEnd(String(windowEndSec));
    }
  }, [windowStartSec, windowEndSec, isAbsolute, t0]);

  const isTrimmed = windowStartSec > 1e-6 || windowEndSec < durationSec - 1e-6;

  const applyWindow = () => {
    if (isAbsolute) {
      const startAbs = fromDatetimeLocalValue(draftStart);
      const endAbs = fromDatetimeLocalValue(draftEnd);
      if (!Number.isFinite(startAbs) || !Number.isFinite(endAbs)) return;
      setAircraftWindow(aircraftId, startAbs - t0, endAbs - t0);
    } else {
      setAircraftWindow(aircraftId, Number(draftStart), Number(draftEnd));
    }
  };

  return (
    <div className="aircraft-window-row">
      <span
        className="aircraft-window-label"
        title="Restrict this flight's visibility on the map, 3D preview, and telemetry to part of its own timeline. Other flights are unaffected and keep their own filter."
      >
        Time filter
      </span>
      <label className="aircraft-window-field">
        <span className="aircraft-window-field-hint">start</span>
        {isAbsolute ? (
          <input
            type="datetime-local"
            step="1"
            min={toDatetimeLocalValue(t0)}
            max={toDatetimeLocalValue(t0 + durationSec)}
            value={draftStart}
            onChange={(e) => setDraftStart(e.target.value)}
          />
        ) : (
          <input
            type="number"
            step="any"
            value={draftStart}
            onChange={(e) => setDraftStart(e.target.value)}
          />
        )}
      </label>
      <span className="aircraft-window-sep">—</span>
      <label className="aircraft-window-field">
        <span className="aircraft-window-field-hint">end</span>
        {isAbsolute ? (
          <input
            type="datetime-local"
            step="1"
            min={toDatetimeLocalValue(t0)}
            max={toDatetimeLocalValue(t0 + durationSec)}
            value={draftEnd}
            onChange={(e) => setDraftEnd(e.target.value)}
          />
        ) : (
          <input
            type="number"
            step="any"
            value={draftEnd}
            onChange={(e) => setDraftEnd(e.target.value)}
          />
        )}
      </label>
      <button
        type="button"
        className="aircraft-window-btn"
        onClick={applyWindow}
        title={isAbsolute ? 'Apply start/end as calendar date-time' : "Apply start/end as seconds elapsed since this flight's own start"}
      >
        Apply
      </button>
      <button
        type="button"
        className="aircraft-window-btn aircraft-window-btn-ghost"
        onClick={() => resetAircraftWindow(aircraftId)}
        disabled={!isTrimmed}
        title="Use this flight's full duration"
      >
        Full flight
      </button>
      {isTrimmed && (
        <span className="aircraft-window-meta">
          trimmed to {isAbsolute ? formatAbsoluteTimestamp(t0 + windowStartSec) : formatSeconds(windowStartSec)}
          {' – '}
          {isAbsolute ? formatAbsoluteTimestamp(t0 + windowEndSec) : formatSeconds(windowEndSec)}
        </span>
      )}
    </div>
  );
}
