import { useEffect, useState } from 'react';
import { useAircraftStore } from '../../features/aircraft/store';
import { useLiveSample } from '../../features/simulation/useLiveSample';
import { TelemetryGrid } from './TelemetryGrid';
import { Aircraft3DPreview } from '../three/Aircraft3DPreview';
import { ChartsPanel } from '../charts/ChartsPanel';
import { RollImpactChart } from '../charts/RollImpactChart';
import { TurnCorrelationChart } from '../charts/TurnCorrelationChart';
import { RateRibbonChart } from '../charts/RateRibbonChart';
import { ElevationVsEsNoChart } from '../charts/ElevationVsEsNoChart';
import { ExtrasChart } from '../charts/ExtrasChart';
import {
  formatAbsoluteTimestamp, formatSeconds, formatTimestamp, fromDatetimeLocalValue,
  isAbsoluteEpochSeconds, toDatetimeLocalValue,
} from '../../lib/geo/time';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];

type Tab = 'pose' | 'telemetry' | 'charts' | 'correlations' | 'extras';

export function AircraftHoverDialog() {
  const selectedId = useAircraftStore((s) => s.selectedId);
  const hoveredId = useAircraftStore((s) => s.hoveredId);
  const pinned = useAircraftStore((s) => s.dialogPinned);
  const collapsed = useAircraftStore((s) => s.dialogCollapsed);
  const setPinned = useAircraftStore((s) => s.setDialogPinned);
  const aircraft = useAircraftStore((s) => s.aircraft);

  // Focus priority: hover wins over selection when the dialog is not pinned;
  // once pinned (via click), it stays on the selected aircraft.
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
                <Aircraft3DPreview aircraftId={focusId} />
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
                  <div className="chart-section-header">Inbound data rate</div>
                  <RateRibbonChart aircraft={focused} />
                </div>
              </>
            )}

            {tab === 'correlations' && (
              <div className="tab-stack">
                <RollImpactChart aircraft={focused} />
                <TurnCorrelationChart aircraft={focused} />
                <ElevationVsEsNoChart aircraft={focused} />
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

/**
 * This flight's own fully independent playback — play/pause/speed/scrub, decoupled
 * from every other loaded flight. Scrubbing/playing is confined to this flight's own
 * time filter (window) below, so narrowing that window narrows this control's range
 * too. The global bottom toolbar only offers bulk "apply to every flight" actions;
 * this is the one that actually controls this specific flight.
 */
function AircraftPlaybackRow({ aircraftId, durationSec, t0 }: { aircraftId: string; durationSec: number; t0: number }) {
  const playbackSec = useAircraftStore((s) => s.playbackSec[aircraftId] ?? 0);
  const playing = useAircraftStore((s) => s.playingMap[aircraftId] ?? false);
  const speed = useAircraftStore((s) => s.speedMap[aircraftId] ?? 1);
  const windowStartSec = useAircraftStore((s) => s.windowStartSec[aircraftId] ?? 0);
  const windowEndSec = useAircraftStore((s) => s.windowEndSec[aircraftId] ?? durationSec);
  const toggleAircraftPlaying = useAircraftStore((s) => s.toggleAircraftPlaying);
  const setAircraftSpeed = useAircraftStore((s) => s.setAircraftSpeed);
  const stepAircraft = useAircraftStore((s) => s.stepAircraft);
  const setAircraftPlayback = useAircraftStore((s) => s.setAircraftPlayback);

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

/**
 * Per-flight time filter. Restricts only this aircraft's visibility on the map/3D
 * preview/telemetry — other loaded flights keep playing across their own full range
 * unless trimmed separately.
 *
 * When the file carries a real absolute timestamp, start/end are edited as calendar
 * date-times (matching the rest of the timeline UI); otherwise they fall back to
 * plain elapsed seconds since this flight's own start. Internally the store always
 * keeps the window as elapsed seconds — only this component's inputs convert to/from
 * absolute clock time for display.
 */
function AircraftWindowRow({ aircraftId, durationSec, t0 }: { aircraftId: string; durationSec: number; t0: number }) {
  const isAbsolute = isAbsoluteEpochSeconds(t0);
  const windowStartSec = useAircraftStore((s) => s.windowStartSec[aircraftId] ?? 0);
  const windowEndSec = useAircraftStore((s) => s.windowEndSec[aircraftId] ?? durationSec);
  const setAircraftWindow = useAircraftStore((s) => s.setAircraftWindow);
  const resetAircraftWindow = useAircraftStore((s) => s.resetAircraftWindow);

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
