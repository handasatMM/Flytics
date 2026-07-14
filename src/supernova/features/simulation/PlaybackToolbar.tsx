import { useSupernovaStore } from '../aircraft/store';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];

/** Bulk playback convenience — mirrors the satellite-comms app's PlaybackToolbar. */
export function PlaybackToolbar() {
  const order = useSupernovaStore((s) => s.order);
  const playingMap = useSupernovaStore((s) => s.playingMap);
  const playAll = useSupernovaStore((s) => s.playAll);
  const pauseAll = useSupernovaStore((s) => s.pauseAll);
  const setAllSpeed = useSupernovaStore((s) => s.setAllSpeed);
  const stepAll = useSupernovaStore((s) => s.stepAll);

  const hasEntities = order.length > 0;
  const anyPlaying = order.some((id) => playingMap[id]);

  return (
    <div className="playback-toolbar">
      <div className="playback-toolbar-controls">
        <button className="icon-btn" onClick={() => stepAll(-10)} disabled={!hasEntities} title="Back 10s (all entities)">⏪</button>
        <button className="icon-btn" onClick={() => stepAll(-1)} disabled={!hasEntities} title="Back 1s (all entities)">◀</button>
        <button
          className={`icon-btn play ${anyPlaying ? 'on' : ''}`}
          onClick={() => (anyPlaying ? pauseAll() : playAll())}
          disabled={!hasEntities}
          title={anyPlaying ? 'Pause all entities' : 'Play all entities'}
        >
          {anyPlaying ? '⏸' : '▶'}
        </button>
        <button className="icon-btn" onClick={() => stepAll(1)} disabled={!hasEntities} title="Forward 1s (all entities)">▶</button>
        <button className="icon-btn" onClick={() => stepAll(10)} disabled={!hasEntities} title="Forward 10s (all entities)">⏩</button>

        <span className="playback-toolbar-label">all entities</span>

        <select
          className="speed"
          defaultValue={1}
          disabled={!hasEntities}
          onChange={(e) => setAllSpeed(Number(e.target.value))}
          title="Set every entity's playback speed"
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
