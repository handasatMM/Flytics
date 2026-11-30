import { useEffect, useState } from 'react';
import { useAircraftStore } from '../aircraft/store';
import {
  formatTimestamp, fromDatetimeLocalValue, isAbsoluteEpochSeconds, toDatetimeLocalValue,
} from '../../lib/geo/time';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192];

/**
 * The one timeline every loaded plane follows. Moving it moves every plane to
 * the same timestamp; a plane with no data at that moment is hidden. Spans
 * all loaded planes (or the time filter, when one is set).
 */
export function PlaybackToolbar() {
  const hasFlights = useAircraftStore((s) => s.order.length > 0);
  const clockSec = useAircraftStore((s) => s.clockSec);
  const playing = useAircraftStore((s) => s.playing);
  const speed = useAircraftStore((s) => s.speed);
  const filterStartSec = useAircraftStore((s) => s.filterStartSec);
  const filterEndSec = useAircraftStore((s) => s.filterEndSec);
  const playAll = useAircraftStore((s) => s.playAll);
  const pauseAll = useAircraftStore((s) => s.pauseAll);
  const setAllSpeed = useAircraftStore((s) => s.setAllSpeed);
  const stepAll = useAircraftStore((s) => s.stepAll);
  const setClock = useAircraftStore((s) => s.setClock);

  const span = filterEndSec - filterStartSec;
  const progress = span > 0 ? (clockSec - filterStartSec) / span : 0;

  return (
    <div className="playback-toolbar">
      <div className="playback-toolbar-controls">
        <button className="icon-btn" onClick={() => stepAll(-600)} disabled={!hasFlights} title="Back 10 minutes">⏪</button>
        <button className="icon-btn" onClick={() => stepAll(-10)} disabled={!hasFlights} title="Back 10 seconds">◀</button>
        <button
          className={`icon-btn play ${playing ? 'on' : ''}`}
          onClick={() => (playing ? pauseAll() : playAll())}
          disabled={!hasFlights}
          title={playing ? 'Pause' : 'Play'}
        >
          {playing ? '⏸' : '▶'}
        </button>
        <button className="icon-btn" onClick={() => stepAll(10)} disabled={!hasFlights} title="Forward 10 seconds">▶</button>
        <button className="icon-btn" onClick={() => stepAll(600)} disabled={!hasFlights} title="Forward 10 minutes">⏩</button>

        <span className="playback-toolbar-time">{hasFlights ? formatTimestamp(clockSec) : '—'}</span>

        <input
          type="range"
          min={0}
          max={10000}
          step={1}
          value={Math.round(progress * 10000)}
          disabled={!hasFlights}
          onChange={(e) => setClock(filterStartSec + (Number(e.target.value) / 10000) * span)}
          className="playback-toolbar-scrub"
          title="Timeline for all planes"
        />

        <select
          className="speed"
          value={speed}
          disabled={!hasFlights}
          onChange={(e) => setAllSpeed(Number(e.target.value))}
          title="Playback speed"
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>{s}×</option>
          ))}
        </select>
      </div>

      <div className="playback-toolbar-controls">
        {hasFlights && <TimeFilterRow />}
        <div className="bottom-credit">
          <span className="bottom-credit-text">פותח ע"י מדור הנדסת מ"מ</span>
        </div>
      </div>
    </div>
  );
}

/**
 * The time filter for the whole timeline: the slider and playback stay inside
 * it, and every plane outside it is hidden. Edited as calendar date-times when
 * the files carry real timestamps, otherwise as plain seconds.
 */
function TimeFilterRow() {
  const rangeStartSec = useAircraftStore((s) => s.rangeStartSec);
  const rangeEndSec = useAircraftStore((s) => s.rangeEndSec);
  const filterStartSec = useAircraftStore((s) => s.filterStartSec);
  const filterEndSec = useAircraftStore((s) => s.filterEndSec);
  const filterIsFull = useAircraftStore((s) => s.filterIsFull);
  const setFilter = useAircraftStore((s) => s.setFilter);
  const resetFilter = useAircraftStore((s) => s.resetFilter);
  const isAbsolute = isAbsoluteEpochSeconds(rangeStartSec);

  const show = (t: number) => (isAbsolute ? toDatetimeLocalValue(t) : String(t));
  const read = (v: string) => (isAbsolute ? fromDatetimeLocalValue(v) : Number(v));

  const [draftStart, setDraftStart] = useState('');
  const [draftEnd, setDraftEnd] = useState('');
  useEffect(() => {
    setDraftStart(show(filterStartSec));
    setDraftEnd(show(filterEndSec));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterStartSec, filterEndSec, isAbsolute]);

  const inputProps = isAbsolute
    ? { type: 'datetime-local', step: '1', min: show(rangeStartSec), max: show(rangeEndSec) }
    : { type: 'number', step: 'any' };

  return (
    <div className="aircraft-window-row playback-filter-row">
      <span className="aircraft-window-label" title="Limit the timeline, for all planes, to part of the time">
        Time filter
      </span>
      <label className="aircraft-window-field">
        <span className="aircraft-window-field-hint">start</span>
        <input {...inputProps} value={draftStart} onChange={(e) => setDraftStart(e.target.value)} />
      </label>
      <span className="aircraft-window-sep">—</span>
      <label className="aircraft-window-field">
        <span className="aircraft-window-field-hint">end</span>
        <input {...inputProps} value={draftEnd} onChange={(e) => setDraftEnd(e.target.value)} />
      </label>
      <button type="button" className="aircraft-window-btn" onClick={() => setFilter(read(draftStart), read(draftEnd))}>
        Apply
      </button>
      <button
        type="button"
        className="aircraft-window-btn aircraft-window-btn-ghost"
        onClick={resetFilter}
        disabled={filterIsFull}
        title="Use the whole time of all loaded planes"
      >
        All time
      </button>
    </div>
  );
}
