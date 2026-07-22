import { StaticMapCanvas } from '../map/StaticMapCanvas';

type Props =
  | { variant: 'loading' }
  | { variant: 'error'; message: string; onBack: () => void };

/**
 * Full-screen state shown while a CSV upload is being parsed/computed by the
 * backend, or if that call failed — matches the module's map-background +
 * centered-card visual language (see FlightSearchScreen).
 */
export function UploadStatusScreen(props: Props) {
  return (
    <div className="debrief-root" dir="rtl">
      <div className="debrief-map-area">
        <StaticMapCanvas />

        <div className="debrief-status-overlay">
          {props.variant === 'loading' ? (
            <div className="debrief-status-card">
              <span className="debrief-spinner" aria-hidden="true" />
              <span className="debrief-status-title">מחשב נתוני גיחה…</span>
              <span className="debrief-status-subtitle">הקובץ נשלח לעיבוד בשרת</span>
            </div>
          ) : (
            <div className="debrief-status-card error">
              <span className="debrief-status-icon" aria-hidden="true">⚠</span>
              <span className="debrief-status-title">העלאת הקובץ נכשלה</span>
              <span className="debrief-status-subtitle">{props.message}</span>
              <button type="button" className="debrief-search-btn" onClick={props.onBack}>חזרה</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
