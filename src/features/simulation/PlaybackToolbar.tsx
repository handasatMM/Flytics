import { useEffect, useState } from 'react';
import { useSimStore } from './store';
import { formatSeconds } from '../../lib/geo/time';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];

export function PlaybackToolbar() {
  const fleetMinSec = useSimStore((s) => s.fleetMinSec);
  const fleetMaxSec = useSimStore((s) => s.fleetMaxSec);
  const minTimeSec = useSimStore((s) => s.minTimeSec);
  const maxTimeSec = useSimStore((s) => s.maxTimeSec);
  const timeSec = useSimStore((s) => s.timeSec);
  const speed = useSimStore((s) => s.speed);
  const playing = useSimStore((s) => s.playing);
  const toggle = useSimStore((s) => s.toggle);
  const setTime = useSimStore((s) => s.setTime);
  const setSpeed = useSimStore((s) => s.setSpeed);
  const step = useSimStore((s) => s.step);
  const setPlaybackWindow = useSimStore((s) => s.setPlaybackWindow);
  const resetPlaybackWindow = useSimStore((s) => s.resetPlaybackWindow);

  const fleetSpan = fleetMaxSec - fleetMinSec;
  const hasFleet = fleetSpan > 0 && Number.isFinite(fleetSpan);
  const hasWindow = maxTimeSec > minTimeSec;
  const progress = hasWindow ? (timeSec - minTimeSec) / (maxTimeSec - minTimeSec) : 0;

  const [draftStartRel, setDraftStartRel] = useState(0);
  const [draftEndRel, setDraftEndRel] = useState(0);

  useEffect(() => {
    if (!hasFleet) return;
    setDraftStartRel(minTimeSec - fleetMinSec);
    setDraftEndRel(maxTimeSec - fleetMinSec);
  }, [fleetMinSec, fleetMaxSec, minTimeSec, maxTimeSec, hasFleet]);

  const applyPlaybackWindow = () => {
    if (!hasFleet) return;
    const a = fleetMinSec + Number(draftStartRel);
    const b = fleetMinSec + Number(draftEndRel);
    setPlaybackWindow(a, b);
  };

  return (
    <div className="playback-toolbar">
      <div className="playback-toolbar-controls">
        <button className="icon-btn" onClick={() => step(-10)} disabled={!hasWindow} title="Back 10s">⏪</button>
        <button className="icon-btn" onClick={() => step(-1)} disabled={!hasWindow} title="Back 1s">◀</button>
        <button className={`icon-btn play ${playing ? 'on' : ''}`} onClick={toggle} disabled={!hasWindow} title={playing ? 'Pause' : 'Play'}>
          {playing ? '⏸' : '▶'}
        </button>
        <button className="icon-btn" onClick={() => step(1)} disabled={!hasWindow} title="Forward 1s">▶</button>
        <button className="icon-btn" onClick={() => step(10)} disabled={!hasWindow} title="Forward 10s">⏩</button>

        <div className="time-display">
          <span className="t-current">{formatSeconds(timeSec - minTimeSec)}</span>
          <span className="t-sep"> / </span>
          <span className="t-total">{formatSeconds(maxTimeSec - minTimeSec)}</span>
        </div>

        <input
          type="range"
          min={0}
          max={1000}
          step={1}
          value={Math.round(progress * 1000)}
          disabled={!hasWindow}
          onChange={(e) => {
            const p = Number(e.target.value) / 1000;
            setTime(minTimeSec + p * (maxTimeSec - minTimeSec));
          }}
          className="scrub"
        />

        <select
          className="speed"
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
          title="Playback speed"
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>{s}×</option>
          ))}
        </select>
      </div>

      <div className="playback-window-row">
        <span className="playback-window-label" title="Restrict scrubbing and playback to part of the loaded timeline (seconds measured from the earliest sample across all flights).">
          Window (s from fleet start)
        </span>
        <label className="playback-window-field">
          <span className="playback-window-field-hint">start</span>
          <input
            type="number"
            step="any"
            disabled={!hasFleet}
            value={Number.isFinite(draftStartRel) ? draftStartRel : 0}
            onChange={(e) => setDraftStartRel(Number(e.target.value))}
          />
        </label>
        <span className="playback-window-sep">—</span>
        <label className="playback-window-field">
          <span className="playback-window-field-hint">end</span>
          <input
            type="number"
            step="any"
            disabled={!hasFleet}
            value={Number.isFinite(draftEndRel) ? draftEndRel : 0}
            onChange={(e) => setDraftEndRel(Number(e.target.value))}
          />
        </label>
        <button
          type="button"
          className="playback-window-btn"
          disabled={!hasFleet}
          onClick={applyPlaybackWindow}
          title="Apply start/end relative to fleet start (earliest timestamp in any loaded file)"
        >
          Apply
        </button>
        <button
          type="button"
          className="playback-window-btn playback-window-btn-ghost"
          disabled={!hasFleet}
          onClick={() => resetPlaybackWindow()}
          title="Use full loaded time range"
        >
          Full flight
        </button>
        {hasFleet && (
          <span className="playback-window-meta">
            fleet {formatSeconds(0)} … {formatSeconds(fleetSpan)} ({fleetSpan.toFixed(1)}s)
          </span>
        )}
        <div className="bottom-credit">
          <span className="bottom-credit-text">פותח ע"י מדור הנדסת מ"מ</span>
        </div>
      </div>
    </div>
  );
}
