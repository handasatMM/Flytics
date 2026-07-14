import { useAircraftStore } from '../aircraft/store';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];

/**
 * Bulk playback convenience — every loaded flight has its own fully independent
 * play/pause/speed/scrub (in its own dialog); this bar just applies an action to all
 * of them at once (e.g. "play everyone", "bump everyone's speed"). It has no position
 * or speed of its own to display, since each flight can be at a different point.
 */
export function PlaybackToolbar() {
  const order = useAircraftStore((s) => s.order);
  const playingMap = useAircraftStore((s) => s.playingMap);
  const playAll = useAircraftStore((s) => s.playAll);
  const pauseAll = useAircraftStore((s) => s.pauseAll);
  const setAllSpeed = useAircraftStore((s) => s.setAllSpeed);
  const stepAll = useAircraftStore((s) => s.stepAll);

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
