import { useCallback, useEffect, useState } from 'react';
import { useFlightDebriefStore } from '../../features/aircraft/store';
import { loadFlightFromDb, searchFlights } from '../../lib/api';
import { importSahronCsv } from '../../../sahron/features/upload/importer';
import { StaticMapCanvas } from '../map/StaticMapCanvas';
import { AiExploreButton } from '../AiExploreButton';
import { LogoLoaderInline } from '../../../components/LogoLoader';
import type { LoadSource } from './UploadStatusScreen';
import type { FlightSearchRow } from '../../lib/apiTypes';
import { PLATFORM_LABELS, type PlatformType } from '../../lib/types';
import { ManagerButton } from '../../../access/ManagerButton';
import { enterModule } from '../../../access/api';
import { useUsablePlatforms } from '../../../lib/auth';
// Imported, not served from public/: the build gives each a content-hashed
// name, so a changed picture reaches browsers that cached the old one.
import kokhavImg from '../../assets/platforms/cokhav.png';
import shovalImg from '../../assets/platforms/shoval.png';
import zeekImg from '../../assets/platforms/zeek.png';
import saharonImg from '../../assets/platforms/sahron.svg';

// Partial, not a full Record: כוכב/זיק have no data source configured yet (a
// separate, not-yet-done task) — omitting them here just means they never
// render as a platform button on this screen.
const PLATFORM_IMAGES: Partial<Record<PlatformType, string>> = {
  kokhav: kokhavImg,
  shoval: shovalImg,
  zeek: zeekImg,
  saharon: saharonImg,
};

/** שובל (DB search) and סהרון (CSV upload) have real data paths today. The
 * others render disabled rather than disappearing, so it's visible that they
 * exist and are coming — and the backend rejects them too, so the screen
 * isn't the only thing enforcing it. */
const AVAILABLE_PLATFORMS: PlatformType[] = ['shoval', 'saharon'];

const ALLOWED_CSV_EXTENSIONS = ['.csv', '.xlsx', '.xls', '.xlsm'];

/** Matches the backend's cap. Kept in both places deliberately: this one gives
 * an instant, specific message, the server-side one is the guarantee. */
const MAX_RANGE_DAYS = 366;

const DAY_MS = 86_400_000;

/** Today, as a yyyy-mm-dd string — matches the <input type="date"> value
 * format directly, no Date round-trip needed. Computed once per module load
 * rather than per render; a debrief session never spans a real calendar day. */
const TODAY = new Date().toISOString().slice(0, 10);

type Props = {
  // Filters and results are owned by the parent (FlightDebriefApp), not this
  // screen: this screen unmounts when a result is opened and remounts on the
  // way back, which would otherwise lose everything kept in local state.
  fromDate: string;
  setFromDate: (v: string) => void;
  toDate: string;
  setToDate: (v: string) => void;
  platformType: PlatformType | null;
  setPlatformType: (v: PlatformType | null) => void;
  tailNumber: string;
  setTailNumber: (v: string) => void;
  rows: FlightSearchRow[] | null;
  setRows: (v: FlightSearchRow[] | null) => void;
  onSelectFlight: (id: string) => void;
  onBack: () => void;
  /** Opens the dictionaries. The button that calls it hides itself for
   * anyone without access, so this is often never invoked. */
  onOpenDictionary: () => void;
  /** Shared loading-screen plumbing. The source decides how the wait is
   * narrated: סהרון reads a file, every other platform queries the lake. */
  onLoadStart: (source: LoadSource, loadId: string) => void;
  onLoadSuccess: (flightIds: string[]) => void;
  onLoadError: (message: string) => void;
};

export function FlightSearchScreen({
  fromDate, setFromDate, toDate, setToDate, platformType, setPlatformType,
  tailNumber, setTailNumber, rows, setRows,
  onBack, onLoadStart, onLoadSuccess, onLoadError, onOpenDictionary,
}: Props) {
  const usablePlatforms = useUsablePlatforms();
  const addFlight = useFlightDebriefStore((s) => s.addFlight);

  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Set to the row cap when the backend says the result list was cut off by
   * it, null otherwise. Local rather than lifted to the parent because it
   * describes one search run, not the selection the rest of the app shares. */
  const [truncatedAt, setTruncatedAt] = useState<number | null>(null);

  // סהרון has no database connection — a flight is a file the operator picks,
  // read in the browser (see sahron/features/upload/importer.ts) rather than
  // uploaded anywhere. The same one-time action as every other platform's
  // "load" step, just skipping the search-by-date-range-and-tail step entirely
  // since the file itself IS the flight.
  const isCsvPlatform = platformType === 'saharon';
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);

  const rangeDays = fromDate && toDate
    ? Math.round((Date.parse(toDate) - Date.parse(fromDate)) / DAY_MS)
    : null;

  // Every reason the search/import can't run, resolved to one message so the
  // button can explain itself instead of just sitting disabled.
  const blocker = (() => {
    if (!platformType) return 'יש לבחור פלטפורמה';
    if (isCsvPlatform) return csvFile ? null : 'יש לבחור קובץ';
    if (!fromDate || !toDate) return 'יש לבחור תאריך התחלה ותאריך סיום';
    if (!tailNumber.trim()) return 'יש להזין מספר זנב';
    if (rangeDays !== null && rangeDays < 0) return 'תאריך הסיום מוקדם מתאריך ההתחלה';
    if (rangeDays !== null && rangeDays > MAX_RANGE_DAYS) {
      return `טווח החיפוש מוגבל לשנה אחת (נבחרו ${rangeDays} ימים)`;
    }
    return null;
  })();

  const handleSearch = useCallback(async (opts?: { keepRows?: boolean }) => {
    if (blocker || !platformType || isCsvPlatform) return;
    setSearching(true);
    setError(null);
    // Skipped on the auto-rerun-on-mount path below, so the previous results
    // stay on screen (and in the left panel) while the fresh ones load,
    // instead of the panel blanking out and then popping back in.
    if (!opts?.keepRows) setRows(null);
    setTruncatedAt(null);
    try {
      const response = await searchFlights({
        fromDate, toDate, tailNumber: tailNumber.trim(), platformType,
      });
      setRows(response.rows);
      // A truncated list looks exactly like a complete one, so it has to say
      // so: without this the operator reads "2,000 results" as "2,000 flights
      // exist" and never learns the rest were cut.
      setTruncatedAt(response.truncated ? response.rowLimit ?? response.rows.length : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSearching(false);
    }
  }, [blocker, fromDate, toDate, tailNumber, platformType, isCsvPlatform, setRows]);

  /**
   * סהרון's whole "load a flight" step — and it never leaves the browser.
   *
   * The file the operator just picked is already in the page. The previous
   * version uploaded it to the pod so the pod could parse it, compute the
   * stats and send a larger payload back; for a 700,000-row export that is
   * ~100 MB up against a 200 MB cap, a parse needing roughly twice the memory
   * the pod is allowed, and a bigger download than the upload. Reading it
   * where it already sits replaces all of that (see sahron/features/upload).
   *
   * שובל still goes through the pod on `handleOpenRow` below, because its data
   * comes from the datalake and there is no local file to read.
   */
  const handleImportCsv = useCallback(async () => {
    if (!csvFile) return;
    setImporting(true);
    // No server is involved, so this id is only the loading screen's handle on
    // this particular load; the worker publishes its real position directly
    // (see sahron/lib/importProgress.ts).
    const loadId = crypto.randomUUID();
    onLoadStart('file', loadId);
    try {
      const result = await importSahronCsv(csvFile);
      // null means the operator closed the mapping dialog — a cancellation,
      // not a failure, so it goes back to the search screen without an error.
      if (!result) { onBack(); return; }
      if (result.flights.length === 0) throw new Error('לא נמצאו גיחות בקובץ.');
      for (const flight of result.flights) addFlight(flight);
      onLoadSuccess(result.flights.map((f) => f.id));
    } catch (e) {
      onLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setImporting(false);
    }
  }, [csvFile, addFlight, onLoadStart, onLoadSuccess, onLoadError, onBack]);

  // Reruns the search automatically when this screen mounts with filters
  // already filled in — which only happens after returning from a debriefed
  // flight, since FlightDebriefApp is what carries the filters across that
  // round trip. `blocker` is falsy only once every field is set, so a
  // genuinely fresh visit (all fields blank) never auto-searches.
  useEffect(() => {
    if (!blocker) void handleSearch({ keepRows: true });
    // Deliberately mount-only: rerunning this whenever `blocker`/`handleSearch`
    // change would fire a search on every keystroke in the filter fields.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Clicking a row runs the second query, through the same loading-screen
   * plumbing every flight load uses. */
  const handleOpenRow = useCallback(async (row: FlightSearchRow) => {
    const loadId = crypto.randomUUID();
    onLoadStart('db', loadId);
    try {
      // The platform selection is mandatory to search at all, so it is always
      // known here — and it is the only place the platform of a database
      // flight is recorded, since the telemetry itself carries no such column.
      const flights = await loadFlightFromDb(
        row.tailNumber, row.sessionNumber, platformType ?? undefined, loadId,
      );
      if (flights.length === 0) throw new Error('לא הוחזרו נתונים עבור הגיחה הזו.');
      for (const flight of flights) addFlight(flight);
      onLoadSuccess(flights.map((f) => f.id));
    } catch (e) {
      onLoadError(e instanceof Error ? e.message : String(e));
    }
  }, [addFlight, onLoadStart, onLoadSuccess, onLoadError, platformType]);

  return (
    <div className="debrief-root" dir="rtl">
      <div className="debrief-topbar">
        <button type="button" className="back-btn" onClick={onBack}>חזרה למסך הבחירה</button>
        <div className="spacer" />
        <AiExploreButton />
        <ManagerButton module="flightdebrief" onOpenDictionary={onOpenDictionary} />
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
            {truncatedAt !== null && (
              <div className="debrief-results-truncated">
                הוצגו {truncatedAt.toLocaleString('he-IL')} גיחות — תקרת התוצאות. ייתכן שיש גיחות
                נוספות בטווח שלא מוצגות. יש לצמצם את טווח התאריכים, או להעלות את מגבלת השורות
                בעמוד הניהול.
              </div>
            )}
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
              {!isCsvPlatform && (
                <div>
                  <span className="debrief-field-label">טווח תאריכים</span>
                  <div className="debrief-date-range">
                    <div className="debrief-date-field">
                      <span className="debrief-date-field-label">מתאריך</span>
                      <input
                        type="date"
                        className="debrief-date-input"
                        // Chromium formats the native date picker's displayed
                        // text using the element's effective language, not the
                        // OS locale — en-GB gives dd/mm/yyyy, matching Israeli
                        // date convention (the underlying value stays ISO
                        // yyyy-mm-dd regardless).
                        lang="en-GB"
                        value={fromDate}
                        // No flight has taken off in the future.
                        max={TODAY}
                        onChange={(e) => {
                          const v = e.target.value;
                          setFromDate(v);
                          // One click for a single-day search: only fills a
                          // still-empty end date, never overwrites one the
                          // user already chose.
                          if (!toDate) setToDate(v);
                        }}
                      />
                    </div>
                    <span className="debrief-date-dash">–</span>
                    <div className="debrief-date-field">
                      <span className="debrief-date-field-label">לתאריך</span>
                      <input
                        type="date"
                        className="debrief-date-input"
                        lang="en-GB"
                        value={toDate}
                        // Pins the picker to the legal window, so the one-year
                        // rule is visible while choosing rather than only after.
                        // Also never past today, same reasoning as fromDate.
                        min={fromDate || undefined}
                        max={fromDate
                          ? [
                            new Date(Date.parse(fromDate) + MAX_RANGE_DAYS * DAY_MS).toISOString().slice(0, 10),
                            TODAY,
                          ].sort()[0]
                          : TODAY}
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
              )}

              <div>
                <span className="debrief-field-label">בחר פלטפורמה</span>
                <div className="debrief-platform-row">
                  {(Object.keys(PLATFORM_IMAGES) as PlatformType[]).map((p) => {
                    const available = AVAILABLE_PLATFORMS.includes(p);
                    // Everyone sees every platform; only granted ones can be
                    // picked. Not `disabled`, so the tooltip still shows — and
                    // the refused click is logged for the platform's admins.
                    const permitted = usablePlatforms.includes(p);
                    return (
                      <button
                        key={p}
                        type="button"
                        className={`debrief-platform-btn ${platformType === p ? 'active' : ''} ${available && permitted ? '' : 'unavailable'}`}
                        title={!permitted
                          ? 'מצטערים, אין לכם הרשאות לפלטפורמה זו'
                          : available ? PLATFORM_LABELS[p] : `${PLATFORM_LABELS[p]} — אין נתונים זמינים`}
                        aria-disabled={!permitted || undefined}
                        disabled={permitted && !available}
                        onClick={() => {
                          if (!permitted) { void enterModule('flightdebrief', p); return; }
                          setPlatformType(platformType === p ? null : p);
                          // Stale results/selection from a different platform
                          // shouldn't linger once the platform itself changes.
                          setRows(null);
                          setCsvFile(null);
                        }}
                      >
                        <img src={PLATFORM_IMAGES[p]} alt={PLATFORM_LABELS[p]} className="debrief-platform-btn-img" />
                        <span className="debrief-platform-btn-label">{PLATFORM_LABELS[p]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {isCsvPlatform ? (
                <div>
                  <span className="debrief-field-label">קובץ גיחה</span>
                  <div className="debrief-csv-upload">
                    <input
                      type="file"
                      accept={ALLOWED_CSV_EXTENSIONS.join(',')}
                      className="debrief-csv-upload-input"
                      onChange={(e) => setCsvFile(e.target.files?.[0] ?? null)}
                    />
                    {csvFile && <span className="debrief-csv-upload-name">{csvFile.name}</span>}
                  </div>
                </div>
              ) : (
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
              )}

              {blocker && <div className="debrief-search-blocker">{blocker}</div>}
              {error && <div className="debrief-search-error">{error}</div>}

              <button
                type="button"
                className="debrief-search-btn"
                onClick={() => void (isCsvPlatform ? handleImportCsv() : handleSearch())}
                disabled={!!blocker || searching || importing}
              >
                {isCsvPlatform
                  ? (importing ? <LogoLoaderInline size={16} label="מייבא…" /> : 'ייבוא גיחה')
                  : (searching ? <LogoLoaderInline size={16} label="מחפש…" /> : 'חפש')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
