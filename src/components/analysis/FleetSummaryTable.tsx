import { useMemo } from 'react';
import type { AircraftDataset } from '../../lib/types';
import { summary, concatFinite } from '../../lib/analysis/stats';
import { esNoColor } from '../../lib/colors';

type Props = { aircraftList: AircraftDataset[] };

type ColDef = {
  key: string;
  label: string;
  unit: string;
  ref: 'esno' | 'rssi' | 'plain';
  derived?: boolean;
  abs?: boolean;
};

const COLS: ColDef[] = [
  { key: 'uavEsNo',  label: 'UAV Es/No',  unit: 'dB',  ref: 'esno' },
  { key: 'gdtEsNo',  label: 'GDT Es/No',  unit: 'dB',  ref: 'esno' },
  { key: 'gdtRssi',  label: 'GDT RSSI',   unit: 'dBm', ref: 'rssi' },
  { key: 'satAngleDeg',    label: 'Sat angle', unit: '°', ref: 'plain', derived: true },
  { key: 'antRxElevation', label: 'RX elev',   unit: '°', ref: 'plain' },
  { key: 'antTxElevation', label: 'TX elev',   unit: '°', ref: 'plain' },
  { key: 'roll',    label: '|Roll|',  unit: '°',  ref: 'plain', abs: true },
];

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
 * `mean ± std  (p05 / p50 / p95)` for the chosen field. Signal-quality cells
 * are tinted using the shared color rules so weak flights pop visually.
 */
export function FleetSummaryTable({ aircraftList }: Props) {
  const rows = useMemo<Row[]>(() => {
    const pick = (a: AircraftDataset, col: ColDef): Float32Array | Float64Array => {
      const src = col.derived
        ? ((a.derived as any)[col.key] as Float32Array | Float64Array)
        : ((a.raw as any)[col.key] as Float32Array | Float64Array);
      if (col.abs && src) {
        const abs = new Float32Array(src.length);
        for (let i = 0; i < src.length; i++) abs[i] = Math.abs(src[i]);
        return abs;
      }
      return src;
    };

    const perAircraft = aircraftList.map<Row>((a) => {
      const stats: Record<string, ReturnType<typeof summary>> = {};
      for (const col of COLS) stats[col.key] = summary(pick(a, col));
      return {
        id: a.id,
        label: a.label,
        color: a.color,
        durationSec: a.meta.durationSec,
        rowCount: a.meta.rowCount,
        stats,
      };
    });

    const fleetStats: Record<string, ReturnType<typeof summary>> = {};
    for (const col of COLS) {
      const parts = aircraftList.map((a) => pick(a, col));
      fleetStats[col.key] = summary(concatFinite(parts));
    }
    perAircraft.push({
      id: '__fleet__',
      label: 'FLEET',
      color: '#f1c40f',
      durationSec: aircraftList.reduce((a, b) => a + b.meta.durationSec, 0),
      rowCount: aircraftList.reduce((a, b) => a + b.meta.rowCount, 0),
      stats: fleetStats,
    });
    return perAircraft;
  }, [aircraftList]);

  const fmt = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : '—');

  return (
    <div className="fleet-table-wrap">
      <table className="fleet-table">
        <thead>
          <tr>
            <th>Aircraft</th>
            <th>Rows</th>
            <th>Duration</th>
            {COLS.map((c) => (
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
              {COLS.map((c) => {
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
