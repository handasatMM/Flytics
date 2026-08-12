import { useCallback, useState } from 'react';
import { useFlightDebriefStore } from '../../features/aircraft/store';
import { loadFlightFromDb, searchFlights } from '../../lib/api';
import { StaticMapCanvas } from '../map/StaticMapCanvas';
import { FlightUploadCard } from './FlightUploadCard';
import type { FlightSearchRow } from '../../lib/apiTypes';
import { PLATFORM_LABELS, type PlatformType } from '../../lib/types';

const PLATFORM_IMAGES: Record<PlatformType, string> = {
  fixedWing: '/cokhav.png',
  rotary: '/shoval.png',
  jet: '/zeek.png',
};

/** Only שובל has data behind it today. The others render disabled rather than
 * disappearing, so it's visible that they exist and are coming — and the
 * backend rejects them too, so the screen isn't the only thing enforcing it. */
const AVAILABLE_PLATFORMS: PlatformType[] = ['rotary'];

/** Matches the backend's cap. Kept in both places deliberately: this one gives
 * an instant, specific message, the server-side one is the guarantee. */
const MAX_RANGE_DAYS = 366;

const DAY_MS = 86_400_000;

type Props = {
  onSelectFlight: (id: string) => void;
  onBack: () => void;
  onUploadStart: () => void;
  onUploadSuccess: (flightIds: string[]) => void;
  onUploadError: (message: string) => void;
};

export function FlightSearchScreen({
  onBack, onUploadStart, onUploadSuccess, onUploadError,
}: Props) {
  const addFlight = useFlightDebriefStore((s) => s.addFlight);

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [platformType, setPlatformType] = useState<PlatformType | null>(null);
  const [tailNumber, setTailNumber] = useState('');

  const [rows, setRows] = useState<FlightSearchRow[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rangeDays = fromDate && toDate
    ? Math.round((Date.parse(toDate) - Date.parse(fromDate)) / DAY_MS)
    : null;

  // Every reason the search can't run, resolved to one message so the button
  // can explain itself instead of just sitting disabled.
  const blocker = (() => {
    if (!fromDate || !toDate) return 'יש לבחור תאריך התחלה ותאריך סיום';
    if (!tailNumber.trim()) return 'יש להזין מספר זנב';
    if (!platformType) return 'יש לבחור פלטפורמה';
    if (rangeDays !== null && rangeDays < 0) return 'תאריך הסיום מוקדם מתאריך ההתחלה';
    if (rangeDays !== null && rangeDays > MAX_RANGE_DAYS) {
      return `טווח החיפוש מוגבל לשנה אחת (נבחרו ${rangeDays} ימים)`;
    }
    return null;
  })();

  const handleSearch = useCallback(async () => {
    if (blocker || !platformType) return;
    setSearching(true);
    setError(null);
    setRows(null);
    try {
      const response = await searchFlights({
        fromDate, toDate, tailNumber: tailNumber.trim(), platformType,
      });
      setRows(response.rows);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSearching(false);
    }
  }, [blocker, fromDate, toDate, tailNumber, platformType]);

  /** Clicking a row runs the second query. Reuses the upload flow's own
   * loading screen and navigation, so a database-loaded flight arrives exactly
   * the way an uploaded one does. */
  const handleOpenRow = useCallback(async (row: FlightSearchRow) => {
    onUploadStart();
    try {
      // The platform selection is mandatory to search at all, so it is always
      // known here — and it is the only place the platform of a database
      // flight is recorded, since the telemetry itself carries no such column.
      const flights = await loadFlightFromDb(row.tailNumber, row.sessionNumber, platformType ?? undefined);
      if (flights.length === 0) throw new Error('לא הוחזרו נתונים עבור הגיחה הזו.');
      for (const flight of flights) addFlight(flight);
      onUploadSuccess(flights.map((f) => f.id));
    } catch (e) {
      onUploadError(e instanceof Error ? e.message : String(e));
    }
  }, [addFlight, onUploadStart, onUploadSuccess, onUploadError, platformType]);

  return (
    <div className="debrief-root" dir="rtl">
      <div className="debrief-topbar">
        <button type="button" className="back-btn" onClick={onBack}>חזרה למסך הבחירה</button>
        <div className="spacer" />
        <div className="brand">
          <img src="/top-logo.jpg" alt="" className="brand-logo-img" width={60} height={60} />
          <span className="brand-name">Flytics</span>
        </div>
      </div>

      <div className="debrief-map-area">
        <StaticMapCanvas />

        {rows !== null && (
          <div className="debrief-results-panel">
            <div className="debrief-results-title">תוצאות חיפוש ({rows.length})</div>
            {rows.length === 0 ? (
              <div className="debrief-results-empty">לא נמצאו גיחות התואמות את החיפוש</div>
            ) : (
              <table className="debrief-results-table">
                <thead>
                  <tr>
                    <th>מספר זנב</th>
                    <th>מזהה גיחה</th>
                    <th>שעת המראה</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={`${row.tailNumber}|${row.sessionNumber}`}
                      className="debrief-results-row"
                      onClick={() => handleOpenRow(row)}
                    >
                      <td>{row.tailNumber}</td>
                      <td>{row.sessionNumber}</td>
                      {/* Left-to-right so the time and date keep the order the
                          backend produced. Inheriting the page's RTL makes the
                          space between them a neutral, and the bidi algorithm
                          then swaps the two number runs. */}
                      <td className="debrief-results-time">{row.takeoffTime}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        <div className="debrief-search-column">
          <div className="debrief-search-panel">
            <div className="debrief-search-accent" />
            <div className="debrief-search-header">
              <span className="debrief-search-title">חיפוש גיחה</span>
              <span className="debrief-search-subtitle">כל השדות נדרשים · טווח עד שנה</span>
            </div>

            <div className="debrief-search-fields">
              <div>
                <span className="debrief-field-label">טווח תאריכים</span>
                <div className="debrief-date-range">
                  <div className="debrief-date-field">
                    <span className="debrief-date-field-label">מתאריך</span>
                    <input
                      type="date"
                      className="debrief-date-input"
                      value={fromDate}
                      onChange={(e) => setFromDate(e.target.value)}
                    />
                  </div>
                  <span className="debrief-date-dash">–</span>
                  <div className="debrief-date-field">
                    <span className="debrief-date-field-label">לתאריך</span>
                    <input
                      type="date"
                      className="debrief-date-input"
                      value={toDate}
                      // Pins the picker to the legal window, so the one-year
                      // rule is visible while choosing rather than only after.
                      min={fromDate || undefined}
                      max={fromDate
                        ? new Date(Date.parse(fromDate) + MAX_RANGE_DAYS * DAY_MS).toISOString().slice(0, 10)
                        : undefined}
                      onChange={(e) => setToDate(e.target.value)}
                    />
                  </div>
                </div>
                {rangeDays !== null && rangeDays >= 0 && (
                  <div className={`debrief-range-note ${rangeDays > MAX_RANGE_DAYS ? 'bad' : ''}`}>
                    {rangeDays} ימים נבחרו
                  </div>
                )}
              </div>

              <div>
                <span className="debrief-field-label">בחר פלטפורמה</span>
                <div className="debrief-platform-row">
                  {(Object.keys(PLATFORM_IMAGES) as PlatformType[]).map((p) => {
                    const available = AVAILABLE_PLATFORMS.includes(p);
                    return (
                      <button
                        key={p}
                        type="button"
                        className={`debrief-platform-btn ${platformType === p ? 'active' : ''} ${available ? '' : 'unavailable'}`}
                        title={available ? PLATFORM_LABELS[p] : `${PLATFORM_LABELS[p]} — אין נתונים זמינים`}
                        disabled={!available}
                        onClick={() => setPlatformType(platformType === p ? null : p)}
                      >
                        <img src={PLATFORM_IMAGES[p]} alt={PLATFORM_LABELS[p]} className="debrief-platform-btn-img" />
                        <span className="debrief-platform-btn-label">{PLATFORM_LABELS[p]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className="debrief-field-label">מספר זנב</span>
                <div className="debrief-number-input-wrap">
                  <span className="debrief-number-icon">#</span>
                  <input
                    type="text"
                    className="debrief-number-input"
                    value={tailNumber}
                    onChange={(e) => setTailNumber(e.target.value)}
                  />
                </div>
              </div>

              {blocker && <div className="debrief-search-blocker">{blocker}</div>}
              {error && <div className="debrief-search-error">{error}</div>}

              <button
                type="button"
                className="debrief-search-btn"
                onClick={handleSearch}
                disabled={!!blocker || searching}
              >
                {searching ? 'מחפש…' : 'חפש'}
              </button>
            </div>
          </div>

          <div className="debrief-or-divider">
            <span className="debrief-or-divider-line" />
            <span className="debrief-or-divider-label">או</span>
            <span className="debrief-or-divider-line" />
          </div>

          <FlightUploadCard
            onUploadStart={onUploadStart}
            onUploadSuccess={onUploadSuccess}
            onUploadError={onUploadError}
          />
        </div>
      </div>
    </div>
  );
}
