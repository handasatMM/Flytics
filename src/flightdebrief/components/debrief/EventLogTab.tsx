import type { FlightDebriefBundle } from '../../lib/apiTypes';

type Props = {
  flight: FlightDebriefBundle;
};

export function EventLogTab({ flight }: Props) {
  const rows = flight.stats.eventLog;

  return (
    <table className="debrief-results-table">
      <thead>
        <tr>
          <th>סוג אירוע</th>
          <th>משך</th>
          <th>זמן האירוע</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} className={`debrief-eventlog-row ${row.severity === 'critical' ? 'critical' : ''}`}>
            <td>{row.label}</td>
            <td>{row.durationSec != null ? formatDuration(row.durationSec) : ''}</td>
            <td>{formatTime(row.timeSec)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec)) return '—';
  const d = new Date(sec * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
