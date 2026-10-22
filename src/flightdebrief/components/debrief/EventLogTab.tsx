import type { FlightDebriefBundle } from '../../lib/apiTypes';
import { xAxisModeFor, type XAxisMode } from '../../lib/xAxisMode';

type Props = {
  flight: FlightDebriefBundle;
  /** Index into flight.stats.eventLog, or null when nothing is selected. */
  selectedIndex?: number | null;
  /** Clicking the already-selected row passes null (deselect) rather than
   * its own index again - the caller doesn't need to special-case a toggle. */
  onSelectEvent?: (index: number | null) => void;
};

export function EventLogTab({ flight, selectedIndex = null, onSelectEvent }: Props) {
  const rows = flight.stats.eventLog;
  // A row-keyed flight's events carry row positions, not seconds (see
  // xAxisMode.ts). Formatted as a clock, row 5,115 read as a time of day and a
  // 121-row episode as "00:02:01" — both confidently wrong.
  const mode = xAxisModeFor(flight);

  return (
    <table className="debrief-results-table">
      <thead>
        <tr>
          <th>סוג אירוע</th>
          <th>משך</th>
          <th>{mode === 'index' ? 'שורה' : 'זמן האירוע'}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr
            key={i}
            className={`debrief-eventlog-row ${i === selectedIndex ? 'selected' : ''}`}
            onClick={() => onSelectEvent?.(i === selectedIndex ? null : i)}
          >
            <td>{row.label}</td>
            <td>{row.durationSec != null ? formatSpan(mode, row.durationSec) : ''}</td>
            <td>{formatMoment(mode, row.timeSec)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function formatMoment(mode: XAxisMode, value: number): string {
  if (mode === 'index') return Number.isFinite(value) ? Math.round(value).toLocaleString('he-IL') : '—';
  return formatTime(value);
}

function formatSpan(mode: XAxisMode, value: number): string {
  if (mode === 'index') return `${Math.round(value).toLocaleString('he-IL')} שורות`;
  return formatDuration(value);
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
