import { useEffect, useState } from 'react';
import { useSupernovaStore } from '../../features/aircraft/store';
import { useLiveSample } from '../../features/simulation/useLiveSample';
import { TelemetryGrid } from './TelemetryGrid';
import { ChartsPanel } from '../charts/ChartsPanel';
import { ExtrasChart } from '../charts/ExtrasChart';
import { Entity3DPreview } from '../three/Entity3DPreview';
import {
  formatAbsoluteTimestamp, formatSeconds, formatTimestamp, fromDatetimeLocalValue,
  isAbsoluteEpochSeconds, toDatetimeLocalValue,
} from '../../../lib/geo/time';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];

type Tab = 'pose' | 'telemetry' | 'charts' | 'extras';

export function EntityHoverDialog() {
  const selectedId = useSupernovaStore((s) => s.selectedId);
  const hoveredId = useSupernovaStore((s) => s.hoveredId);
  const pinned = useSupernovaStore((s) => s.dialogPinned);
  const collapsed = useSupernovaStore((s) => s.dialogCollapsed);
  const setPinned = useSupernovaStore((s) => s.setDialogPinned);
  const aircraft = useSupernovaStore((s) => s.aircraft);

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
        title={collapsed && pinned ? 'Click this entity on the map to expand' : undefined}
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
          <EntityPlaybackRow
            aircraftId={focusId!}
            durationSec={focused.meta.durationSec}
            t0={focused.raw.timeSec[0]}
          />

          <EntityWindowRow
            aircraftId={focusId!}
            durationSec={focused.meta.durationSec}
            t0={focused.raw.timeSec[0]}
          />

          <div className="dialog-tabs">
            <TabBtn active={tab === 'pose'} onClick={() => setTab('pose')}>3D Pose</TabBtn>
            <TabBtn active={tab === 'telemetry'} onClick={() => setTab('telemetry')}>Telemetry</TabBtn>
            <TabBtn active={tab === 'charts'} onClick={() => setTab('charts')}>Charts</TabBtn>
            <TabBtn active={tab === 'extras'} onClick={() => setTab('extras')}>
              Extras{Object.keys(focused.raw.extras).length > 0 ? ` (${Object.keys(focused.raw.extras).length})` : ''}
            </TabBtn>
          </div>

          <div className="dialog-body">
            {tab === 'pose' && (
              <div className="tab-pose">
                <Entity3DPreview aircraftId={focusId} />
                <TelemetryGrid sample={sample} />
              </div>
            )}

            {tab === 'telemetry' && (
              <TelemetryGrid sample={sample} />
            )}

            {tab === 'charts' && (
              <ChartsPanel aircraft={focused} />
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

/** This entity's own fully independent playback — mirrors the satellite-comms app's
 * AircraftPlaybackRow. */
function EntityPlaybackRow({ aircraftId, durationSec, t0 }: { aircraftId: string; durationSec: number; t0: number }) {
  const playbackSec = useSupernovaStore((s) => s.playbackSec[aircraftId] ?? 0);
  const playing = useSupernovaStore((s) => s.playingMap[aircraftId] ?? false);
  const speed = useSupernovaStore((s) => s.speedMap[aircraftId] ?? 1);
  const windowStartSec = useSupernovaStore((s) => s.windowStartSec[aircraftId] ?? 0);
  const windowEndSec = useSupernovaStore((s) => s.windowEndSec[aircraftId] ?? durationSec);
  const toggleAircraftPlaying = useSupernovaStore((s) => s.toggleAircraftPlaying);
  const setAircraftSpeed = useSupernovaStore((s) => s.setAircraftSpeed);
  const stepAircraft = useSupernovaStore((s) => s.stepAircraft);
  const setAircraftPlayback = useSupernovaStore((s) => s.setAircraftPlayback);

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
        title="This entity's own playback speed"
      >
        {SPEEDS.map((s) => (
          <option key={s} value={s}>{s}×</option>
        ))}
      </select>
    </div>
  );
}

/** Per-entity time filter — mirrors the satellite-comms app's AircraftWindowRow. */
function EntityWindowRow({ aircraftId, durationSec, t0 }: { aircraftId: string; durationSec: number; t0: number }) {
  const isAbsolute = isAbsoluteEpochSeconds(t0);
  const windowStartSec = useSupernovaStore((s) => s.windowStartSec[aircraftId] ?? 0);
  const windowEndSec = useSupernovaStore((s) => s.windowEndSec[aircraftId] ?? durationSec);
  const setAircraftWindow = useSupernovaStore((s) => s.setAircraftWindow);
  const resetAircraftWindow = useSupernovaStore((s) => s.resetAircraftWindow);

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
        title="Restrict this entity's visibility on the map and telemetry to part of its own timeline. Other entities are unaffected and keep their own filter."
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
        title={isAbsolute ? 'Apply start/end as calendar date-time' : "Apply start/end as seconds elapsed since this entity's own start"}
      >
        Apply
      </button>
      <button
        type="button"
        className="aircraft-window-btn aircraft-window-btn-ghost"
        onClick={() => resetAircraftWindow(aircraftId)}
        disabled={!isTrimmed}
        title="Use this entity's full duration"
      >
        Full recording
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
