import { useCallback, useEffect, useMemo, useState } from 'react';
import ReactECharts from 'echarts-for-react';
import {
  fetchEntryLog, fetchEntryStats, formatTs, MODULE_LABELS, FD_PLATFORM_LABELS,
  type EntryStats, type LogEntry,
} from '../access/api';

/**
 * SSO access dashboard (owner only): every attempt to enter a module, granted
 * or denied, with all the SSO claims the person arrived with — KPIs, entries
 * per module per day, and the log itself.
 */

const MODULES = ['satcom', 'supernova', 'groundcom', 'flightdebrief'];
// Fixed module → colour, so a module keeps its colour across filters.
const MODULE_COLORS: Record<string, string> = {
  satcom: '#3498db', supernova: '#9b59b6', groundcom: '#2ecc71', flightdebrief: '#f39c12',
};
const PAGE = 100;

export function AccessDashboardCard() {
  const [stats, setStats] = useState<EntryStats | null>(null);
  const [days, setDays] = useState(30);
  const [module, setModule] = useState<string>('');
  const [log, setLog] = useState<{ total: number; entries: LogEntry[] } | null>(null);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchEntryStats(days).then(setStats).catch((e) => setError(String(e?.message ?? e)));
  }, [days]);

  const loadLog = useCallback(() => {
    fetchEntryLog(module || null, PAGE, page * PAGE).then(setLog).catch((e) => setError(String(e?.message ?? e)));
  }, [module, page]);
  useEffect(() => { loadLog(); }, [loadLog]);

  const option = useMemo(() => {
    if (!stats) return null;
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis' },
      legend: { top: 0, textStyle: { color: '#9fb0c3' } },
      grid: { left: 40, right: 16, top: 32, bottom: 28 },
      xAxis: {
        type: 'category',
        data: stats.series.map((d) => d.day.slice(5)),
        axisLabel: { color: '#7d8ea3' },
        axisLine: { lineStyle: { color: '#2c3a4d' } },
      },
      yAxis: {
        type: 'value', minInterval: 1,
        axisLabel: { color: '#7d8ea3' },
        splitLine: { lineStyle: { color: '#1c2735' } },
      },
      series: MODULES.map((m) => ({
        name: MODULE_LABELS[m],
        type: 'bar',
        stack: 'entries',
        itemStyle: { color: MODULE_COLORS[m] },
        data: stats.series.map((d) => Number(d[m] ?? 0)),
      })),
    };
  }, [stats]);

  return (
    <div className="db-card">
      {error && <div className="dc-error">{error}</div>}

      {stats && (
        <>
          <div className="access-kpis">
            <Kpi label="כניסות" value={stats.total} />
            <Kpi label="אושרו" value={stats.granted} />
            <Kpi label="נדחו" value={stats.denied} tone="bad" />
            <Kpi label="אנשים" value={stats.people} />
            <Kpi label="אנשים שנדחו" value={stats.deniedPeople} tone="bad" />
          </div>

          <div className="access-kpis">
            {MODULES.map((m) => (
              <Kpi key={m} label={MODULE_LABELS[m]} value={stats.perModule[m] ?? 0}
                sub={stats.deniedPerModule[m] ? `${stats.deniedPerModule[m]} נדחו` : undefined}
                color={MODULE_COLORS[m]} />
            ))}
          </div>

          <div className="access-chart-head">
            <span className="db-label">כניסות לפי מודול ויום</span>
            <select className="db-input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={7}>7 ימים</option>
              <option value={30}>30 ימים</option>
              <option value={90}>90 ימים</option>
              <option value={365}>שנה</option>
            </select>
          </div>
          {option && stats.series.length > 0
            ? <ReactECharts option={option} style={{ height: 240 }} notMerge />
            : <div className="db-hint">אין כניסות בטווח.</div>}
        </>
      )}

      <div className="access-chart-head">
        <span className="db-label">יומן כניסות{log ? ` (${log.total.toLocaleString('he-IL')})` : ''}</span>
        <select className="db-input" value={module} onChange={(e) => { setModule(e.target.value); setPage(0); }}>
          <option value="">כל המודולים</option>
          {MODULES.map((m) => <option key={m} value={m}>{MODULE_LABELS[m]}</option>)}
        </select>
      </div>

      {log && (
        <div className="access-grid-wrap">
          <table className="manager-table">
            <thead><tr><th>זמן</th><th>מודול</th><th>תוצאה</th><th>שם</th><th>מזהה</th><th>פרטי SSO</th></tr></thead>
            <tbody>
              {log.entries.map((e, i) => (
                <tr key={`${e.ts}-${i}`}>
                  <td>{formatTs(e.ts)}</td>
                  <td>{MODULE_LABELS[e.module] ?? e.module}{e.platform ? ` · ${FD_PLATFORM_LABELS[e.platform] ?? e.platform}` : ''}</td>
                  <td className={e.granted ? 'access-ok' : 'access-denied'}>
                    {e.granted ? 'אושר' : `נדחה${e.reason ? ` (${REASONS[e.reason] ?? e.reason})` : ''}`}
                  </td>
                  <td>{e.name ?? '—'}</td>
                  <td dir="ltr">{e.identifier ?? '—'}</td>
                  <td>
                    {Object.keys(e.claims ?? {}).length === 0 ? '—' : (
                      <button type="button" className="dc-btn" onClick={() => setOpen(open === i ? null : i)}>
                        {open === i ? 'הסתרה' : `${Object.keys(e.claims).length} שדות`}
                      </button>
                    )}
                    {open === i && <pre className="access-claims" dir="ltr">{JSON.stringify(e.claims, null, 2)}</pre>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="dc-actions">
            <button type="button" className="dc-btn" disabled={page === 0} onClick={() => setPage(page - 1)}>חדשות יותר</button>
            <button type="button" className="dc-btn" disabled={(page + 1) * PAGE >= log.total}
              onClick={() => setPage(page + 1)}>ישנות יותר</button>
          </div>
        </div>
      )}
    </div>
  );
}

const REASONS: Record<string, string> = {
  'not-signed-in': 'לא מחובר',
  'no-grant': 'ללא הרשאה',
  'sso-not-configured': 'SSO לא מוגדר',
};

function Kpi({ label, value, sub, tone, color }: {
  label: string; value: number; sub?: string; tone?: 'bad'; color?: string;
}) {
  return (
    <div className={`access-kpi ${tone ?? ''}`} style={color ? { borderTopColor: color } : undefined}>
      <div className="access-kpi-value">{value.toLocaleString('he-IL')}</div>
      <div className="access-kpi-label">{label}</div>
      {sub && <div className="access-kpi-sub">{sub}</div>}
    </div>
  );
}
