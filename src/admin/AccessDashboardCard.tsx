import { useCallback, useEffect, useMemo, useState } from 'react';
import ReactECharts from 'echarts-for-react';
import {
  fetchEntryLog, fetchEntryStats, formatTs, MODULE_LABELS, FD_PLATFORM_LABELS, scopeLabel,
  type EntryStats, type LogEntry, type LogView, type SessionEntry,
} from '../access/api';

/**
 * Entry dashboard (owner only): every attempt to enter a module, granted or
 * denied, with all the SSO claims the person arrived with — KPIs, entries per
 * module per day, and the log itself.
 *
 * Two views of the same log. "Sessions" (the default) counts a visit once:
 * everything one person did within an hour of their first entry is one row.
 * "Every entry" is the raw log, one row per module opened.
 */

const MODULES = ['satcom', 'supernova', 'groundcom', 'flightdebrief'];
// Fixed module → colour, so a module keeps its colour across filters.
const MODULE_COLORS: Record<string, string> = {
  satcom: '#3498db', supernova: '#9b59b6', groundcom: '#2ecc71', flightdebrief: '#f39c12',
};
const PAGE = 200;

export function AccessDashboardCard() {
  const [view, setView] = useState<LogView>('sessions');
  const [stats, setStats] = useState<EntryStats | null>(null);
  const [days, setDays] = useState(30);
  const [module, setModule] = useState<string>('');
  const [log, setLog] = useState<{ total: number; entries: (LogEntry | SessionEntry)[] } | null>(null);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchEntryStats(days, view).then(setStats).catch((e) => setError(String(e?.message ?? e)));
  }, [days, view]);

  const loadLog = useCallback(() => {
    setOpen(null);
    fetchEntryLog(view, module || null, PAGE, page * PAGE).then(setLog).catch((e) => setError(String(e?.message ?? e)));
  }, [view, module, page]);
  useEffect(() => { loadLog(); }, [loadLog]);

  const sessions = view === 'sessions';
  const unit = sessions ? 'ביקורים' : 'כניסות';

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

      <div className="access-chart-head">
        <div className="access-view-toggle" role="group" aria-label="תצוגה">
          <button type="button" className={`dc-btn ${sessions ? 'dc-btn-primary' : ''}`}
            onClick={() => { if (!sessions) { setLog(null); setView('sessions'); setPage(0); } }}>ביקורים (שעה = ביקור)</button>
          <button type="button" className={`dc-btn ${!sessions ? 'dc-btn-primary' : ''}`}
            onClick={() => { if (sessions) { setLog(null); setView('all'); setPage(0); } }}>כל כניסה</button>
        </div>
        <select className="db-input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={7}>7 ימים</option>
          <option value={30}>30 ימים</option>
          <option value={90}>90 ימים</option>
          <option value={365}>שנה</option>
        </select>
      </div>

      {stats && (
        <>
          <div className="access-kpis">
            <Kpi label={unit} value={stats.total} />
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

          <span className="db-label">{unit} לפי מודול ויום</span>
          {option && stats.series.length > 0
            ? <ReactECharts option={option} style={{ height: 240 }} notMerge />
            : <div className="db-hint">אין {unit} בטווח.</div>}
        </>
      )}

      <div className="access-chart-head">
        <span className="db-label">יומן {unit}{log ? ` (${log.total.toLocaleString('he-IL')})` : ''}</span>
        <select className="db-input" value={module} onChange={(e) => { setModule(e.target.value); setPage(0); }}>
          <option value="">כל המודולים</option>
          {MODULES.map((m) => <option key={m} value={m}>{MODULE_LABELS[m]}</option>)}
        </select>
      </div>

      {log && (
        <div className="access-grid-wrap">
          {sessions
            ? <SessionTable rows={log.entries as SessionEntry[]} open={open} setOpen={setOpen} />
            : <EntryTable rows={log.entries as LogEntry[]} open={open} setOpen={setOpen} />}
          <div className="dc-actions">
            <button type="button" className="dc-btn" disabled={page === 0} onClick={() => setPage(page - 1)}>חדשות יותר</button>
            <span className="db-hint">
              {log.total === 0 ? '' : `${page * PAGE + 1}–${Math.min((page + 1) * PAGE, log.total)} מתוך ${log.total.toLocaleString('he-IL')}`}
            </span>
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

type TableProps<T> = { rows: T[]; open: number | null; setOpen: (i: number | null) => void };

function Claims({ i, claims, open, setOpen }: {
  i: number; claims: Record<string, unknown>; open: number | null; setOpen: (i: number | null) => void;
}) {
  const n = Object.keys(claims ?? {}).length;
  if (n === 0) return <>—</>;
  return (
    <>
      <button type="button" className="dc-btn" onClick={() => setOpen(open === i ? null : i)}>
        {open === i ? 'הסתרה' : `${n} שדות`}
      </button>
      {open === i && <pre className="access-claims" dir="ltr">{JSON.stringify(claims, null, 2)}</pre>}
    </>
  );
}

function SessionTable({ rows, open, setOpen }: TableProps<SessionEntry>) {
  return (
    <table className="manager-table">
      <thead><tr><th>התחלה</th><th>שם</th><th>מזהה</th><th>מודולים</th><th>תוצאה</th><th>כניסות</th><th>פרטי SSO</th></tr></thead>
      <tbody>
        {rows.map((s, i) => (
          <tr key={`${s.ts}-${s.identifier ?? ''}-${i}`}>
            <td>{formatTs(s.ts)}</td>
            <td>{s.identifier ? (s.name ?? '—') : 'לא מחוברים'}</td>
            <td dir="ltr">{s.identifier ?? '—'}</td>
            <td>{s.modules.map((w) => <span key={w} className="manager-chip">{scopeLabel(w)}</span>)}</td>
            <td className={s.denied === 0 ? 'access-ok' : s.granted === 0 ? 'access-denied' : ''}>
              {s.denied === 0 ? 'אושר'
                : s.granted === 0 ? `נדחה${s.reason ? ` (${REASONS[s.reason] ?? s.reason})` : ''}`
                  : `חלקי (${s.denied} נדחו)`}
            </td>
            <td>{s.entries}</td>
            <td><Claims i={i} claims={s.claims} open={open} setOpen={setOpen} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function EntryTable({ rows, open, setOpen }: TableProps<LogEntry>) {
  return (
    <table className="manager-table">
      <thead><tr><th>זמן</th><th>מודול</th><th>תוצאה</th><th>שם</th><th>מזהה</th><th>פרטי SSO</th></tr></thead>
      <tbody>
        {rows.map((e, i) => (
          <tr key={`${e.ts}-${i}`}>
            <td>{formatTs(e.ts)}</td>
            <td>{MODULE_LABELS[e.module] ?? e.module}{e.platform ? ` · ${FD_PLATFORM_LABELS[e.platform] ?? e.platform}` : ''}</td>
            <td className={e.granted ? 'access-ok' : 'access-denied'}>
              {e.granted ? 'אושר' : `נדחה${e.reason ? ` (${REASONS[e.reason] ?? e.reason})` : ''}`}
            </td>
            <td>{e.name ?? '—'}</td>
            <td dir="ltr">{e.identifier ?? '—'}</td>
            <td><Claims i={i} claims={e.claims} open={open} setOpen={setOpen} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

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
