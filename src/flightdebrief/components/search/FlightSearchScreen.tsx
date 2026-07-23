import { useEffect, useMemo, useState } from 'react';
import { useFlightDebriefStore } from '../../features/aircraft/store';
import { fetchDemoFlights } from '../../lib/api';
import { StaticMapCanvas } from '../map/StaticMapCanvas';
import { FlightUploadCard } from './FlightUploadCard';
import type { FlightDebriefBundle } from '../../lib/apiTypes';
import { PLATFORM_LABELS, platformLabel, type PlatformType } from '../../lib/types';

const PLATFORM_IMAGES: Record<PlatformType, string> = {
  fixedWing: '/cokhav.png',
  rotary: '/shoval.png',
  jet: '/zeek.png',
};

type Props = {
  onSelectFlight: (id: string) => void;
  onBack: () => void;
  onUploadStart: () => void;
  onUploadSuccess: (flightIds: string[]) => void;
  onUploadError: (message: string) => void;
};

export function FlightSearchScreen({
  onSelectFlight, onBack, onUploadStart, onUploadSuccess, onUploadError,
}: Props) {
  const flights = useFlightDebriefStore((s) => s.flights);
  const order = useFlightDebriefStore((s) => s.order);
  const addFlight = useFlightDebriefStore((s) => s.addFlight);

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [platformType, setPlatformType] = useState<PlatformType | null>(null);
  const [tailNumber, setTailNumber] = useState('');
  const [sortieId, setSortieId] = useState('');
  const [hasSearched, setHasSearched] = useState(false);

  // Seed demo flights once so the search screen has real content to filter over.
  useEffect(() => {
    if (order.length > 0) return;
    let cancelled = false;
    fetchDemoFlights()
      .then(({ flights }) => {
        if (cancelled) return;
        for (const f of flights) addFlight(f);
      })
      .catch((e) => {
        // Seed data is a nice-to-have, not critical path — log and let the
        // (empty) search screen render regardless.
        console.error('Failed to load demo flights:', e);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const results = useMemo(() => {
    if (!hasSearched) return [];
    return order
      .map((id) => flights[id])
      .filter((f): f is FlightDebriefBundle => !!f)
      .filter((f) => {
        if (fromDate && f.meta.date < fromDate) return false;
        if (toDate && f.meta.date > toDate) return false;
        if (platformType && f.meta.platformType !== platformType) return false;
        if (tailNumber.trim() && !f.meta.tailNumber.toLowerCase().includes(tailNumber.trim().toLowerCase())) return false;
        if (sortieId.trim() && !f.meta.sortieId.toLowerCase().includes(sortieId.trim().toLowerCase())) return false;
        return true;
      })
      .sort((a, b) => b.meta.date.localeCompare(a.meta.date));
  }, [hasSearched, order, flights, fromDate, toDate, platformType, tailNumber, sortieId]);

  const hasAnyFilter = fromDate || toDate || platformType || tailNumber.trim() || sortieId.trim();

  return (
    <div className="debrief-root" dir="rtl">
      <div className="debrief-topbar">
        <button type="button" className="back-btn" onClick={onBack}>חזרה למסך הבחירה</button>
        <div className="debrief-topbar-icon" aria-hidden="true">◐</div>
        <div className="spacer" />
        <div className="brand">
          <img src="/top-logo.jpg" alt="" className="brand-logo-img" width={60} height={60} />
          <span className="brand-name">Flytics</span>
        </div>
      </div>

      <div className="debrief-map-area">
        <StaticMapCanvas />

        {hasSearched && (
          <div className="debrief-results-panel">
            <div className="debrief-results-title">תוצאות חיפוש ({results.length})</div>
            {results.length === 0 ? (
              <div className="debrief-results-empty">לא נמצאו גיחות התואמות את החיפוש</div>
            ) : (
              <table className="debrief-results-table">
                <thead>
                  <tr>
                    <th>תאריך</th>
                    <th>מספר זנב</th>
                    <th>מזהה גיחה</th>
                    <th>פלטפורמה</th>
                    <th>משך</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((f) => (
                    <tr key={f.id} className="debrief-results-row" onClick={() => onSelectFlight(f.id)}>
                      <td>{f.meta.date}</td>
                      <td>{f.meta.tailNumber}</td>
                      <td>{f.meta.sortieId}</td>
                      <td>{platformLabel(f.meta.platformType)}</td>
                      <td>{formatDuration(f.meta.durationSec)}</td>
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
              <span className="debrief-search-title">🔍 חיפוש גיחה</span>
              <span className="debrief-search-subtitle">סנן גיחה לפי פרמטרים</span>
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
                      onChange={(e) => setToDate(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div>
                <span className="debrief-field-label">בחר פלטפורמה</span>
                <div className="debrief-platform-row">
                  {(Object.keys(PLATFORM_IMAGES) as PlatformType[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`debrief-platform-btn ${platformType === p ? 'active' : ''}`}
                      title={PLATFORM_LABELS[p]}
                      onClick={() => setPlatformType(platformType === p ? null : p)}
                    >
                      <img src={PLATFORM_IMAGES[p]} alt={PLATFORM_LABELS[p]} className="debrief-platform-btn-img" />
                      <span className="debrief-platform-btn-label">{PLATFORM_LABELS[p]}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="debrief-field-label">סנן לפי מספר זנב</span>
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

              <div>
                <span className="debrief-field-label">סנן לפי מזהה גיחה</span>
                <div className="debrief-number-input-wrap">
                  <span className="debrief-number-icon">#</span>
                  <input
                    type="text"
                    className="debrief-number-input"
                    value={sortieId}
                    onChange={(e) => setSortieId(e.target.value)}
                  />
                </div>
              </div>

              {hasAnyFilter && (
                <button type="button" className="debrief-search-btn" onClick={() => setHasSearched(true)}>
                  סנן
                </button>
              )}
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

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h > 0 ? `${h}ש ${m}ד` : `${m}ד`;
}
