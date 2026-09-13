import { useGroundComStore } from './store';

/** Forked from the base app's AircraftLegend.tsx against this module's own
 * store. */
export function AircraftLegend() {
  const { aircraft, order, visible, selectedId, setVisible, select, removeAircraft } = useGroundComStore();

  if (order.length === 0) {
    return <div className="legend-empty">No aircraft loaded. Upload a CSV to begin.</div>;
  }

  return (
    <div className="legend">
      {order.map((id) => {
        const a = aircraft[id];
        if (!a) return null;
        const isSelected = selectedId === id;
        const isVisible = visible[id] !== false;
        return (
          <div
            key={id}
            className={`legend-row ${isSelected ? 'selected' : ''}`}
            onClick={() => select(id)}
          >
            <input
              type="checkbox"
              checked={isVisible}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setVisible(id, e.target.checked)}
              title="Toggle visibility"
            />
            <span className="swatch" style={{ background: a.color }} />
            <span className="label" title={a.meta.fileName}>{a.label}</span>
            <span className="meta">{a.meta.rowCount.toLocaleString()} rows</span>
            <button
              className="remove"
              onClick={(e) => { e.stopPropagation(); removeAircraft(id); }}
              title="Remove aircraft"
            >×</button>
          </div>
        );
      })}
    </div>
  );
}
