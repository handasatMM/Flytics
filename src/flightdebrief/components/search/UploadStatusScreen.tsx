import { useEffect, useState } from 'react';
import { StaticMapCanvas } from '../map/StaticMapCanvas';
import { LogoLoader } from '../../../components/LogoLoader';

/** Where the flight is coming from. The work is genuinely different - a
 * warehouse query versus reading and parsing an uploaded file - so the
 * narration has to be too: telling a סהרון operator the app is "connecting to
 * the lake" describes something that is not happening. */
export type LoadSource = 'db' | 'file';

type Props =
  | { variant: 'loading'; source: LoadSource }
  | { variant: 'error'; message: string; onBack: () => void };

type Stage = { title: string; subtitle?: string };

/**
 * Narrates the real sequence of work a DB flight load goes through server-side
 * (see backend/flightdebrief/app/routes/db_route.py's load_flight: main query
 * -> count query -> build_flights_from_columns -> build_flight_bundle -> JSON
 * back down). There is no live progress signal from the server for any of
 * this — one request, one response, nothing streamed — so this advances
 * through the stages on a timer as a best-guess narration, weighted toward
 * the query stage since that's the one field data has shown to dominate on
 * large flights. It deliberately holds on the last stage rather than looping
 * or completing early: it never claims to be done before the real response
 * has actually arrived.
 */
const STAGES_BY_SOURCE: Record<LoadSource, Stage[]> = {
  db: [
    { title: 'שולף נתוני גיחה', subtitle: 'מתחבר לאגם ושולף את הגיחה שנבחרה' },
    { title: 'מחשב מידע' },
    { title: 'בונה תצוגות' },
    { title: 'כמעט מוכן' },
  ],
  // סהרון has no database connection - the flight arrives as an uploaded CSV
  // (see FlightSearchScreen's handleImportCsv), so the first stage is reading
  // and parsing that file, not querying anything.
  file: [
    { title: 'קורא קובץ', subtitle: 'מנתח את הקובץ שנבחר' },
    { title: 'מחשב מידע' },
    { title: 'בונה תצוגות' },
    { title: 'כמעט מוכן' },
  ],
};

/** Time spent on stages[0..length-2] before advancing to the next one. The
 * last stage has no duration — it's held until the component unmounts
 * (i.e. until the real response resolves and the view changes away). */
const STAGE_DURATIONS_MS = [3800, 2600, 2200];

function useLoadingStage(active: boolean, stages: Stage[]): Stage {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!active) return;
    setIndex(0);
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const step = (i: number) => {
      if (i >= STAGE_DURATIONS_MS.length) return;
      timer = setTimeout(() => {
        if (cancelled) return;
        setIndex(i + 1);
        step(i + 1);
      }, STAGE_DURATIONS_MS[i]);
    };
    step(0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active]);

  return stages[Math.min(index, stages.length - 1)];
}

/**
 * Full-screen state shown while a flight is being loaded/computed by the
 * backend, or if that call failed — matches the module's map-background +
 * centered-card visual language (see FlightSearchScreen).
 */
export function UploadStatusScreen(props: Props) {
  const stages = STAGES_BY_SOURCE[props.variant === 'loading' ? props.source : 'db'];
  const stage = useLoadingStage(props.variant === 'loading', stages);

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
