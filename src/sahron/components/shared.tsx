import { useMemo } from 'react';
import { StaticChart, downsamplePairs } from '../../components/charts/base';
import {
  AXIS_LABEL_COLOR, TIME_SCALE, chartGrid, lineSeries, multiSeriesTooltip,
  seriesColor, timeAxis, valueAxis,
} from '../../flightdebrief/lib/chartTheme';
import { QUALITY_BAD } from '../../flightdebrief/lib/palette';
import type { NumericSeries } from '../../flightdebrief/lib/apiTypes';
import type { RoleStat } from '../lib/types';
import { sahronRole } from '../lib/schema/roles';

/** A number, or an em-dash when there is genuinely nothing to show. A missing
 * reading must never render as 0 — that reads as a measurement of zero. */
export function fmt(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toFixed(digits);
}

export function fmtInt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return Math.round(value).toLocaleString('he-IL');
}

export function fmtDuration(totalSec: number | null | undefined): string {
  if (totalSec === null || totalSec === undefined || !Number.isFinite(totalSec)) return '—';
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.round((totalSec % 3600) / 60);
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}` : `${minutes} דק'`;
}

export function StatTile({
  label, value, hint, warn,
}: {
  label: string;
  value: string;
  hint?: string;
  warn?: boolean;
}) {
  return (
    <div className="debrief-stat-tile static" style={warn ? { borderColor: QUALITY_BAD } : undefined}>
      <span className="debrief-stat-label">{label}</span>
      <div className="debrief-stat-value sahron-num" style={warn ? { color: QUALITY_BAD } : undefined}>
        {value}
      </div>
      {hint && <div className="debrief-stat-hint" style={{ color: '#64748b' }}>{hint}</div>}
    </div>
  );
}

export function TileGrid({ columns = 2, children }: { columns?: number; children: React.ReactNode }) {
  return (
    <div className="debrief-stat-grid" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
      {children}
    </div>
  );
}

export function SectionTitle({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <div style={{ marginTop: '0.9rem' }}>
      <div style={{ fontSize: '0.8125rem', fontWeight: 600, color: '#e2e8f0' }}>{children}</div>
      {hint && <div style={{ fontSize: '0.6875rem', color: '#64748b', marginTop: '0.125rem' }}>{hint}</div>}
    </div>
  );
}

/** Min / max / mean for every role in a group. */
export function RoleStatsTable({ stats }: { stats: RoleStat[] }) {
  if (stats.length === 0) {
    return <div className="debrief-tab-placeholder">אין עמודות עם נתונים בקטגוריה זו</div>;
  }
  return (
    <table className="debrief-results-table" style={{ marginTop: '0.5rem' }}>
      <thead>
        <tr>
          <th>מדד</th>
          <th>מינימום</th>
          <th>ממוצע</th>
          <th>מקסימום</th>
        </tr>
      </thead>
      <tbody>
        {stats.map((s) => (
          <tr key={s.roleId}>
            <td>
              {s.label}
              {s.unit && <span style={{ color: '#64748b' }}>{` (${s.unit})`}</span>}
            </td>
            <td className="sahron-num">{fmt(s.min)}</td>
            <td className="sahron-num">{fmt(s.mean)}</td>
            <td className="sahron-num">{fmt(s.max)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Several roles plotted against time on ONE value axis.
 *
 * One axis is deliberate: a second y-scale makes two series look comparable
 * when they are not, which is the single most misleading thing a telemetry
 * chart can do. Callers therefore group only roles that share a unit — the
 * three cylinder temperatures, or the four pump currents — and anything on a
 * different scale gets its own chart instead.
 */
export function RoleChart({
  roleIds, seriesByRole, timeSec, height = 180,
}: {
  roleIds: string[];
  seriesByRole: Record<string, NumericSeries>;
  timeSec: NumericSeries;
  height?: number;
}) {
  const present = roleIds.filter((id) => seriesByRole[id] !== undefined);

  const option = useMemo(() => {
    const times = Float64Array.from(timeSec as ArrayLike<number>, (t: number) => t * TIME_SCALE);
    const names: string[] = [];
    const unitByName: Record<string, string | undefined> = {};
    const series = present.map((roleId, i) => {
      const role = sahronRole(roleId);
      const name = role?.label ?? roleId;
      names.push(name);
      unitByName[name] = role?.unit ?? undefined;
      return lineSeries({
        name,
        color: seriesColor(i),
        data: downsamplePairs(times, seriesByRole[roleId]!),
      });
    });
    const multiple = series.length > 1;
    return {
      grid: chartGrid(multiple ? 1 : 0),
      xAxis: timeAxis('index'),
      yAxis: valueAxis(),
      tooltip: multiSeriesTooltip(unitByName, 'index'),
      // A legend is always present for two or more series, so identity never
      // rests on colour alone; one series is named by its section heading.
      ...(multiple
        ? { legend: { data: names, bottom: 2, textStyle: { color: AXIS_LABEL_COLOR, fontSize: 10 } } }
        : {}),
      series,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [present.join('|'), seriesByRole, timeSec]);

  if (present.length === 0) {
    return <div className="debrief-tab-placeholder">אין נתונים לגרף זה</div>;
  }
  return <StaticChart option={option} height={height} notMerge />;
}
