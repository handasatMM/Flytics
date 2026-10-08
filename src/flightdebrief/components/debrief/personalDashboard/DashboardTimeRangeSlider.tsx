import { useEffect, useState } from 'react';
import { formatClockTime } from '../../../../lib/geo/time';
import type { XAxisMode } from '../../../lib/xAxisMode';

type Props = {
  /** The flight's own first/last timestamp — the slider's fixed bounds. */
  minSec: number;
  maxSec: number;
  /** null means "whole flight" (both handles at their extremes). */
  range: readonly [number, number] | null;
  onChange: (range: readonly [number, number] | null) => void;
  /** Clock or row position — see xAxisMode.ts. */
  xMode?: XAxisMode;
};

/** Parses "H:MM" / "HH:MM:SS" typed by the operator into that same clock time
 * on the flight's own calendar day (taken from `baseSec`) — flights don't
 * cross midnight, so the date never needs to be entered separately. */
function parseClockOnDate(baseSec: number, text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  const d = new Date(baseSec * 1000);
  d.setHours(Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : 0, 0);
  return d.getTime() / 1000;
}

/** The personal dashboard's time-range slider — sits next to the object-adder
 * in the toolbar. Two overlaid native range inputs (a standard lightweight
 * dual-handle pattern: both full-width and transparent, only their thumbs
 * accept pointer events via CSS) rather than a custom drag implementation. */
export function DashboardTimeRangeSlider({ minSec, maxSec, range, onChange, xMode = 'time' }: Props) {
  // In row mode the handles select a span of rows, so the boxes show and
  // accept plain integers. Rendering a row number as a clock would read as
  // 00:00:12 for row 12, which is not a time and not a row.
  const show = (v: number) => (xMode === 'index'
    ? String(Math.round(v))
    : formatClockTime(v));
  const parse = (text: string): number | null => {
    if (xMode !== 'index') return parseClockOnDate(minSec, text);
    const n = Number(text.trim().replace(/[^\d-]/g, ''));
    return Number.isFinite(n) ? n : null;
  };
  const [start, end] = range ?? [minSec, maxSec];
  const [startText, setStartText] = useState(show(start));
  const [endText, setEndText] = useState(show(end));

  // Keeps the text boxes following the sliders/clear button — but not
  // fighting the operator's own typing (only resyncs when the committed
  // value actually moved, not on every keystroke of the other field).
  useEffect(() => { setStartText(show(start)); }, [start, xMode]);
  useEffect(() => { setEndText(show(end)); }, [end, xMode]);

  const span = Math.max(1, maxSec - minSec);

  const commit = (nextStart: number, nextEnd: number) => {
    const s = Math.min(Math.max(nextStart, minSec), maxSec);
    const e = Math.min(Math.max(nextEnd, minSec), maxSec);
    const lo = Math.min(s, e);
    const hi = Math.max(s, e);
    // Snapped back to null at the full span, so the rest of the dashboard
    // takes the same "whole flight" path it always has, not a range that
    // merely happens to equal the flight's own bounds.
    onChange(lo <= minSec + 0.5 && hi >= maxSec - 0.5 ? null : [lo, hi]);
  };

  return (
    <div className="dashboard-range-wrap">
      <div className="dashboard-range-slider">
        <div className="range-track" />
        <div
          className="range-fill"
          style={{
            insetInlineStart: `${((start - minSec) / span) * 100}%`,
            insetInlineEnd: `${100 - ((end - minSec) / span) * 100}%`,
          }}
        />
        <input
          type="range" className="range-input range-input-start" aria-label="תחילת הטווח"
          min={minSec} max={maxSec} step={1} value={start}
          onChange={(e) => commit(Number(e.target.value), end)}
        />
        <input
          type="range" className="range-input range-input-end" aria-label="סוף הטווח"
          min={minSec} max={maxSec} step={1} value={end}
          onChange={(e) => commit(start, Number(e.target.value))}
        />
      </div>
      <div className="dashboard-range-times">
        <input
          type="text" className="dashboard-range-time-input" value={startText}
          onChange={(e) => setStartText(e.target.value)}
          onBlur={() => {
            const t = parse(startText);
            if (t !== null) commit(t, end); else setStartText(show(start));
          }}
        />
        <span>–</span>
        <input
          type="text" className="dashboard-range-time-input" value={endText}
          onChange={(e) => setEndText(e.target.value)}
          onBlur={() => {
            const t = parse(endText);
            if (t !== null) commit(start, t); else setEndText(show(end));
          }}
        />
        {range !== null && (
          <button type="button" className="dashboard-range-clear" onClick={() => onChange(null)} title="איפוס — חזרה לכל הגיחה">
            ✕
          </button>
        )}
      </div>
    </div>
  );
}
