import { useEffect, useState } from 'react';
import { fetchLoadProgress } from '../../lib/api';
import type { LoadProgress } from '../../lib/api';
import { StaticMapCanvas } from '../map/StaticMapCanvas';
import { LogoLoader } from '../../../components/LogoLoader';

/** Where the flight is coming from. The work is genuinely different - a
 * warehouse query versus reading and parsing an uploaded file - so the
 * narration has to be too: telling a סהרון operator the app is "connecting to
 * the lake" describes something that is not happening. */
export type LoadSource = 'db' | 'file';

type Props =
  | { variant: 'loading'; source: LoadSource; loadId: string }
  | { variant: 'error'; message: string; onBack: () => void };

/**
 * What the loading screen says, and where it gets it.
 *
 * There is no timer here and no scripted sequence. Every stage shown is one
 * the server reported having reached; when the server has nothing to say, the
 * screen says nothing specific rather than guessing.
 *
 * The previous version advanced through four messages on fixed timeouts
 * totalling 8.6s, for an operation that measures ~40s in the field. The result
 * was that ~32 seconds of every load sat on the final label, which made a
 * message that was not a stage at all look like the slowest part of the work.
 * A guess that is wrong most of the time is worse than no guess.
 *
 * The stages are the real ones, in the order db_route.py performs them:
 * the warehouse query, turning columns into typed series, computing the stats
 * bundles, then serialising and sending. A CSV import simply never reports
 * `query`, because it never runs one.
 */
const STAGE_TEXT: Record<string, { title: string; subtitle?: string }> = {
  query: { title: 'שולף נתוני גיחה', subtitle: 'מריץ שאילתה באגם ומושך את שורות הגיחה' },
  parse: { title: 'מנתח עמודות', subtitle: 'ממיר את עמודות המקור לסדרות מדודות' },
  stats: { title: 'מחשב סטטיסטיקות', subtitle: 'אירועים, ניתוקים, מצבי טיסה וחריגות' },
  sending: { title: 'מעביר ומכין תצוגה' },
};

/** Shown until the server reports a stage, and whenever it stops reporting
 * one. Deliberately says only what is certainly true. */
const UNKNOWN: { title: string; subtitle?: string } = { title: 'טוען גיחה' };

const POLL_MS = 1000;

function useServerStage(loadId: string | null) {
  const [progress, setProgress] = useState<LoadProgress | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!loadId) return;
    const startedAt = Date.now();
    let cancelled = false;

    // The elapsed counter is the one thing the client knows for itself, and it
    // is always true - it is a clock, not a prediction.
    const ticker = setInterval(() => {
      if (!cancelled) setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);

    const poll = async () => {
      const next = await fetchLoadProgress(loadId);
      if (cancelled) return;
      // A null answer means "nothing known right now", which can happen
      // between stages or on another replica. Keep showing the last stage the
      // server did report rather than flickering back to the generic message.
      if (next) setProgress(next);
      timer = window.setTimeout(poll, POLL_MS);
    };
    let timer = window.setTimeout(poll, 0);

    return () => {
      cancelled = true;
      clearInterval(ticker);
      clearTimeout(timer);
    };
  }, [loadId]);

  return { progress, elapsedSec };
}

function formatElapsed(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

/**
 * Full-screen state shown while a flight is being loaded/computed by the
 * backend, or if that call failed — matches the module's map-background +
 * centered-card visual language (see FlightSearchScreen).
 */
export function UploadStatusScreen(props: Props) {
  const { progress, elapsedSec } = useServerStage(props.variant === 'loading' ? props.loadId : null);
  const stage = (progress?.stage && STAGE_TEXT[progress.stage]) || UNKNOWN;
  // Rows arrive in batches during the query, so this counts up through the
  // longest stage by far. Absent until the warehouse actually sends something,
  // which is itself worth seeing.
  const rows = progress?.stage === 'query' ? progress.rowsFetched : null;

  return (
    <div className="debrief-root" dir="rtl">
      <div className="debrief-map-area">
        <StaticMapCanvas />

        <div className="debrief-status-overlay">
          {props.variant === 'loading' ? (
            <div className="debrief-status-card">
              <LogoLoader size={64} />
              <span className="debrief-status-title">{stage.title}</span>
              {stage.subtitle && <span className="debrief-status-subtitle">{stage.subtitle}</span>}
              <span className="debrief-status-elapsed">
                {rows != null && <b>{rows.toLocaleString('he-IL')} שורות · </b>}
                {formatElapsed(elapsedSec)}
              </span>
            </div>
          ) : (
            <div className="debrief-status-card error">
              <span className="debrief-status-icon" aria-hidden="true">⚠</span>
              <span className="debrief-status-title">טעינת הגיחה נכשלה</span>
              <span className="debrief-status-subtitle">{props.message}</span>
              <button type="button" className="debrief-search-btn" onClick={props.onBack}>חזרה</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
