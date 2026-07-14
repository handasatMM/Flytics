import { useMemo } from 'react';
import { summary, concatFinite } from '../../lib/analysis/stats';
import { esNoColor } from '../../lib/colors';

export type FleetTableColDef<T> = {
  key: string;
  label: string;
  unit: string;
  ref: 'esno' | 'rssi' | 'plain';
  get: (a: T) => Float32Array | Float64Array;
  abs?: boolean;
};

type EntityMeta = { id: string; label: string; color: string; durationSec: number; rowCount: number };

type Props<T> = {
  aircraftList: T[];
  cols: FleetTableColDef<T>[];
  meta: (a: T) => EntityMeta;
};

type Row = {
  id: string;
  label: string;
  color: string;
  durationSec: number;
  rowCount: number;
  stats: Record<string, ReturnType<typeof summary>>;
};

/**
 * Compact per-aircraft KPI table plus a "Fleet" row. Each column shows
 * `mean ± std  (p10 / p50 / p90)` for the chosen field. Signal-quality cells
 * are tinted using the shared color rules so weak flights pop visually.
 *
 * Generic over the dataset type + column list so both the satellite-comms and
 * Supernova analysis dialogs can reuse it with their own meaningful columns.
 */
export function FleetSummaryTable<T>({ aircraftList, cols, meta }: Props<T>) {
  const rows = useMemo<Row[]>(() => {
    const pick = (a: T, col: FleetTableColDef<T>): Float32Array | Float64Array => {
      const src = col.get(a);
      if (col.abs && src) {
        const abs = new Float32Array(src.length);
        for (let i = 0; i < src.length; i++) abs[i] = Math.abs(src[i]);
        return abs;
      }
      return src;
    };

    const perAircraft = aircraftList.map<Row>((a) => {
      const m = meta(a);
      const stats: Record<string, ReturnType<typeof summary>> = {};
      for (const col of cols) stats[col.key] = summary(pick(a, col));
      return { id: m.id, label: m.label, color: m.color, durationSec: m.durationSec, rowCount: m.rowCount, stats };
    });

    const fleetStats: Record<string, ReturnType<typeof summary>> = {};
    for (const col of cols) {
      const parts = aircraftList.map((a) => pick(a, col));
      fleetStats[col.key] = summary(concatFinite(parts));
    }
    perAircraft.push({
      id: '__fleet__',
      label: 'FLEET',
      color: '#f1c40f',
      durationSec: aircraftList.reduce((acc, a) => acc + meta(a).durationSec, 0),
      rowCount: aircraftList.reduce((acc, a) => acc + meta(a).rowCount, 0),
      stats: fleetStats,
    });
    return perAircraft;
  }, [aircraftList, cols, meta]);

  const fmt = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : '—');

  return (
    <div className="fleet-table-wrap">
      <table className="fleet-table">
        <thead>
          <tr>
            <th>Aircraft</th>
            <th>Rows</th>
            <th>Duration</th>
            {cols.map((c) => (
              <th key={c.key}>{c.label}<div className="fleet-sub">mean ± std</div></th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={r.id === '__fleet__' ? 'fleet-total' : ''}>
              <td className="fleet-id">
                <span className="fleet-swatch" style={{ background: r.color }} />
                {r.label}
              </td>
              <td className="fleet-num">{r.rowCount.toLocaleString()}</td>
              <td className="fleet-num">{formatDuration(r.durationSec)}</td>
              {cols.map((c) => {
                const s = r.stats[c.key];
                const cellStyle: React.CSSProperties = {};
                if (c.ref === 'esno' && Number.isFinite(s.mean)) {
                  const band = esNoColor(s.mean);
                  cellStyle.borderLeft = `3px solid ${band.hex}`;
                }
                return (
                  <td key={c.key} className="fleet-num" style={cellStyle} title={`n=${s.n.toLocaleString()}`}>
                    <div>{fmt(s.mean)} <span className="fleet-dim">± {fmt(s.std)}</span></div>
                    <div className="fleet-dim fleet-sub">
                      p05 {fmt(s.p05)} · p50 {fmt(s.p50)} · p95 {fmt(s.p95)}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec)) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}h${m.toString().padStart(2, '0')}m`;
  if (m > 0) return `${m}m${s.toString().padStart(2, '0')}s`;
  return `${s}s`;
}
