import { useGroundComStore } from '../aircraft/store';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];

/** Forked from the base app's PlaybackToolbar.tsx against this module's own
 * store — see there for why this bar has no position/speed of its own. */
export function PlaybackToolbar() {
  const order = useGroundComStore((s) => s.order);
  const playingMap = useGroundComStore((s) => s.playingMap);
  const playAll = useGroundComStore((s) => s.playAll);
  const pauseAll = useGroundComStore((s) => s.pauseAll);
  const setAllSpeed = useGroundComStore((s) => s.setAllSpeed);
  const stepAll = useGroundComStore((s) => s.stepAll);

  const hasFlights = order.length > 0;
  const anyPlaying = order.some((id) => playingMap[id]);

  return (
    <div className="playback-toolbar">
      <div className="playback-toolbar-controls">
        <button className="icon-btn" onClick={() => stepAll(-10)} disabled={!hasFlights} title="Back 10s (all flights)">⏪</button>
        <button className="icon-btn" onClick={() => stepAll(-1)} disabled={!hasFlights} title="Back 1s (all flights)">◀</button>
        <button
          className={`icon-btn play ${anyPlaying ? 'on' : ''}`}
          onClick={() => (anyPlaying ? pauseAll() : playAll())}
          disabled={!hasFlights}
          title={anyPlaying ? 'Pause all flights' : 'Play all flights'}
        >
          {anyPlaying ? '⏸' : '▶'}
        </button>
        <button className="icon-btn" onClick={() => stepAll(1)} disabled={!hasFlights} title="Forward 1s (all flights)">▶</button>
        <button className="icon-btn" onClick={() => stepAll(10)} disabled={!hasFlights} title="Forward 10s (all flights)">⏩</button>

        <span className="playback-toolbar-label">all flights</span>

        <select
          className="speed"
          defaultValue={1}
          disabled={!hasFlights}
          onChange={(e) => setAllSpeed(Number(e.target.value))}
          title="Set every flight's playback speed"
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>{s}×</option>
          ))}
        </select>

        <div className="bottom-credit">
          <span className="bottom-credit-text">פותח ע"י מדור הנדסת מ"מ</span>
        </div>
      </div>
    </div>
  );
}
