import { useRef, useState } from 'react';
import type { Map as LeafletMap } from 'leaflet';
import { StaticMapCanvas } from '../map/StaticMapCanvas';
import { PHASE_COLORS, PHASE_LABELS } from '../../lib/flightPhases';
import { platformLabel } from '../../lib/types';
import { downloadFlightReportPdf } from '../../lib/api';
import { captureFlightReport } from '../../lib/pdfExport';
import { formatSeconds } from '../../../lib/geo/time';
import type { FlightDebriefBundle, FlightModeSegment } from '../../lib/apiTypes';
import { EventLogTab } from './EventLogTab';
import { CommsTab } from './CommsTab';
import type { CommsSubTab } from './CommsTab';
import { PersonalDashboardTab } from './personalDashboard/PersonalDashboardTab';
import { ProfileChartPanel } from './ProfileChartPanel';
import type { ChartMetric } from './chartKinds';

/** Formats an optional stat: a dash when the source column wasn't present, so
 * a missing reading is never shown as a real measurement of zero. */
function optional(value: number | null | undefined, digits: number, unit: string): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${value.toFixed(digits)} ${unit}`;
}

type Tab = 'overview' | 'eventlog' | 'comms' | 'navigation' | 'maatadim' | 'personaldashboard';

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'נתוני גיחה' },
  { id: 'eventlog', label: 'לוג אירועים' },
  { id: 'comms', label: 'תקשורת' },
  { id: 'navigation', label: 'ניווט' },
  { id: 'maatadim', label: 'מטע"דים' },
  { id: 'personaldashboard', label: 'דאשבורד אישי' },
];

type Props = {
  flight: FlightDebriefBundle;
  onBack: () => void;
};

/**
 * The debrief report shell: static full-route map + a tabbed side panel.
 * `flight` is a fully pre-computed bundle (from the backend for an uploaded
 * CSV, or built client-side for a demo flight) — this view and every tab only
 * ever render, never compute.
 */
export function FlightDebriefView({ flight, onBack }: Props) {
  const [tab, setTab] = useState<Tab>('overview');
  const [commsSubTab, setCommsSubTab] = useState<CommsSubTab>('main');
  const [profileMetrics, setProfileMetrics] = useState<Set<ChartMetric>>(new Set());
  // Raw columns the user added to the pop-out graph on top of the tile metrics.
  const [chartExtraColumns, setChartExtraColumns] = useState<string[]>([]);
  const [altitudeSourceId, setAltitudeSourceId] = useState(flight.raw.altitudeSeries[0]?.id);
  const [pdfState, setPdfState] = useState<'idle' | 'generating' | 'error'>('idle');
  const mapWrapperRef = useRef<HTMLDivElement>(null);
  // The live Leaflet instance, so the PDF export can project coordinates with
  // the map's own transform instead of screenshotting its SVG overlay.
  const mapInstanceRef = useRef<LeafletMap | null>(null);

  const stats = flight.stats.overview;
  const segments = flight.stats.flightPhases;
  const modeSegments = flight.stats.flightModeSegments;

  const toggleProfileMetric = (metric: ChartMetric) => {
    setProfileMetrics((prev) => {
      const next = new Set(prev);
      if (next.has(metric)) next.delete(metric); else next.add(metric);
      return next;
    });
  };

  // The panel stays open while it has anything to draw — including when every
  // tile metric is off but the user has added raw columns of their own.
  const popoutVisible = tab !== 'personaldashboard'
    && (profileMetrics.size > 0 || chartExtraColumns.length > 0);

  const handleDownloadPdf = async () => {
    setPdfState('generating');
    try {
      // No longer drives the map through each comms tab: the basemap is
      // rasterised once and every trail is drawn onto a copy of it, so the
      // view stays put and three full-viewport captures are avoided.
      const payload = await captureFlightReport(flight, mapWrapperRef.current, mapInstanceRef.current);
      const blob = await downloadFlightReportPdf(flight, payload);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `flight-debrief-${flight.meta.tailNumber}-${flight.meta.date}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setPdfState('idle');
    } catch (e) {
      console.error('Failed to generate PDF report:', e);
      setPdfState('error');
    }
  };

  return (
    <div className="debrief-root" dir="rtl">
      <div className="debrief-view-header">
        <button type="button" className="back-btn" onClick={onBack}>חזרה לחיפוש</button>
        <span className="debrief-view-title">נתוני טיסה</span>
        <button
          type="button"
          className="back-btn"
          onClick={handleDownloadPdf}
          disabled={pdfState === 'generating'}
        >
          {pdfState === 'generating' ? 'מייצר PDF…' : pdfState === 'error' ? 'שגיאה — נסה שוב' : 'הורדת דוח PDF'}
        </button>
        <div className="spacer" />
        <div className="debrief-view-meta">
          <span>תאריך המראה: <b>{flight.meta.date} {formatTime(flight.raw.timeSec[0])}</b></span>
          <span>מספר זנב: <b>{flight.meta.tailNumber}</b></span>
          <span>סוג פלטפורמה: <b>{platformLabel(flight.meta.platformType)}</b></span>
        </div>
        <div className="brand">
          <img src="/top-logo.jpg" alt="" className="brand-logo-img" width={60} height={60} />
          <span className="brand-name">Flytics</span>
        </div>
      </div>

      <div className="debrief-map-area">
        <div ref={mapWrapperRef} style={{ width: '100%', height: '100%' }}>
          <StaticMapCanvas
            flight={flight}
            commsMode={tab === 'comms' ? commsSubTab : null}
            onMapReady={(map) => { mapInstanceRef.current = map; }}
          />
        </div>

        {popoutVisible && (
          <ProfileChartPanel
            flight={flight}
            metrics={profileMetrics}
            onToggleMetric={toggleProfileMetric}
            extraColumns={chartExtraColumns}
            onChangeExtraColumns={setChartExtraColumns}
            altitudeSourceId={altitudeSourceId}
            onSelectAltitudeSource={setAltitudeSourceId}
          />
        )}

        <div className={`debrief-tab-panel${tab === 'personaldashboard' ? ' wide' : ''}`}>
          <div className="dialog-tabs">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`tab-btn ${tab === t.id ? 'active' : ''}`}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'overview' ? (
            <div>
              {!stats.windowFromWow && (
                <div className="debrief-window-note">
                  לא שויכה עמודת "משקל על גלגלים" — הנתונים מחושבים על כל הקובץ ולא על זמן האוויר בלבד.
                </div>
              )}

              <div className="debrief-stat-grid">
                <StatTile
                  label="משך גיחה"
                  value={formatDuration(stats.durationSec)}
                  hint={stats.windowFromWow
                    ? `${formatTime(stats.landingTimeSec)} ← ${formatTime(stats.takeoffTimeSec)}`
                    : 'כל הקובץ'}
                />
                <StatTile
                  label="גובה מקסימלי" value={`${stats.maxAltitudeFt.toFixed(0)} ft`}
                  clickable active={profileMetrics.has('altitude')}
                  onClick={() => toggleProfileMetric('altitude')}
                  hint={profileMetrics.has('altitude') ? 'מוצג בגרף' : 'לחץ להצגת גרף'}
                />
                <StatTile
                  label="מהירות קרקעית ממוצעת"
                  value={optional(stats.avgGroundSpeedKmh, 0, 'קמ"ש')}
                  clickable active={profileMetrics.has('speed')}
                  onClick={() => toggleProfileMetric('speed')}
                  hint={profileMetrics.has('speed')
                    ? `מוצג בגרף · מרבית ${stats.maxSpeedKmh.toFixed(0)}`
                    : `לחץ להצגת גרף · מרבית ${stats.maxSpeedKmh.toFixed(0)}`}
                />
                {/* All three fuel tiles open a graph. The two level-based ones
                    share the `fuel` series — the used figure is its
                    max-minus-min and the landing figure a point on it — so
                    they highlight together by design. */}
                <StatTile
                  label="צריכת דלק בגיחה" value={optional(stats.fuelUsedL, 1, 'L')}
                  clickable={stats.fuelUsedL != null}
                  active={profileMetrics.has('fuel')}
                  onClick={() => toggleProfileMetric('fuel')}
                  hint={stats.fuelUsedL == null ? undefined
                    : profileMetrics.has('fuel') ? 'מפלס הדלק מוצג בגרף' : 'לחץ להצגת מפלס הדלק'}
                />
                <StatTile
                  label="צריכת דלק ממוצעת"
                  value={optional(stats.avgFuelConsumptionLph, 1, 'L/h')}
                  clickable={stats.avgFuelConsumptionLph != null}
                  active={profileMetrics.has('fuelRate')}
                  onClick={() => toggleProfileMetric('fuelRate')}
                  hint={stats.avgFuelConsumptionLph == null ? undefined
                    : profileMetrics.has('fuelRate') ? 'קצב הצריכה מוצג בגרף' : 'לחץ להצגת קצב הצריכה'}
                />
                <StatTile
                  label="כמות דלק בנחיתה" value={optional(stats.fuelAtLandingL, 1, 'L')}
                  clickable={stats.fuelAtLandingL != null}
                  active={profileMetrics.has('fuel')}
                  onClick={() => toggleProfileMetric('fuel')}
                  hint={stats.fuelAtLandingL == null ? undefined
                    : profileMetrics.has('fuel') ? 'מפלס הדלק מוצג בגרף' : 'לחץ להצגת מפלס הדלק'}
                />
                <StatTile
                  label="מרחק גיחה" value={`${stats.distanceKm.toFixed(1)} ק"מ`}
                  hint={stats.distanceSource === 'odometer' ? 'לפי מד המרחק בקובץ' : 'מחושב מהקואורדינטות'}
                />
                <StatTile
                  label="מתח מטוס ממוצע" value={optional(stats.avgBatteryV, 2, 'V')}
                  clickable={stats.avgBatteryV != null}
                  active={profileMetrics.has('battery')}
                  onClick={() => toggleProfileMetric('battery')}
                  hint={stats.avgBatteryV == null ? undefined
                    : profileMetrics.has('battery') ? 'מוצג בגרף' : 'לחץ להצגת גרף'}
                />
              </div>

              <div className="debrief-quality-card">
                {/* A drawn status bar rather than a glyph — a ✓/⚠ character
                    renders as a colour emoji on some platforms and as a bare
                    outline on others, so it never matched the panel. */}
                <span
                  className={`debrief-quality-icon ${stats.disconnectCount === 0 ? 'ok' : 'warn'}`}
                  aria-hidden="true"
                />
                <div className="debrief-quality-text">
                  <span className="debrief-quality-label">איכות הגיחה</span>
                  <span className="debrief-quality-value">
                    {stats.disconnectCount === 0 ? 'לא זוהו חריגות' : `נמצאו ${stats.disconnectCount} ניתוקי תקשורת`}
                  </span>
                </div>
              </div>

              {modeSegments && modeSegments.length > 0 ? (
                <div className="debrief-phases-section">
                  <span className="debrief-phases-label">מצבי טיסה</span>
                  <div className="debrief-phases-bar">
                    {modeSegments.map((seg, i) => (
                      <div
                        key={i}
                        className="debrief-phases-segment"
                        style={{
                          flex: Math.max(0.001, seg.endTimeSec - seg.startTimeSec),
                          background: seg.colorHex,
                        }}
                      />
                    ))}
                  </div>
                  <div className="debrief-phases-times">
                    {modeSegments.map((seg, i) => (
                      <span key={i}>{formatTime(seg.startTimeSec)}</span>
                    ))}
                    <span>{formatTime(modeSegments[modeSegments.length - 1].endTimeSec)}</span>
                  </div>
                  <div className="debrief-phases-legend">
                    {dedupeModeLegend(modeSegments).map(({ value, colorHex }) => (
                      <span key={value ?? 'gap'} className="debrief-phases-legend-item">
                        <span className="debrief-phases-legend-swatch" style={{ background: colorHex }} />
                        {value === null ? '—' : `מצב ${value}`}
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="debrief-phases-section">
                  <span className="debrief-phases-label">מצבי טיסה</span>
                  <div className="debrief-phases-bar">
                    {segments.map((seg, i) => (
                      <div
                        key={i}
                        className="debrief-phases-segment"
                        style={{
                          flex: Math.max(0.001, seg.endTimeSec - seg.startTimeSec),
                          background: PHASE_COLORS[seg.phase],
                        }}
                      />
                    ))}
                  </div>
                  <div className="debrief-phases-times">
                    {segments.map((seg, i) => (
                      <span key={i}>{formatTime(seg.startTimeSec)}</span>
                    ))}
                    {segments.length > 0 && <span>{formatTime(segments[segments.length - 1].endTimeSec)}</span>}
                  </div>
                  <div className="debrief-phases-legend">
                    {[1, 2, 3].map((p) => (
                      <span key={p} className="debrief-phases-legend-item">
                        <span className="debrief-phases-legend-swatch" style={{ background: PHASE_COLORS[p as 1 | 2 | 3] }} />
                        {PHASE_LABELS[p as 1 | 2 | 3]}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : tab === 'eventlog' ? (
            <EventLogTab flight={flight} />
          ) : tab === 'comms' ? (
            <CommsTab
              flight={flight}
              commsSubTab={commsSubTab}
              onSelectCommsSubTab={setCommsSubTab}
            />
          ) : tab === 'personaldashboard' ? (
            <PersonalDashboardTab flight={flight} />
          ) : (
            <div className="debrief-tab-placeholder">בבנייה</div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * One Flight Info tile.
 *
 * Tiles that open a graph and tiles that are read-only used to look identical
 * — same surface, same accent-blue hint text — so half the grid advertised an
 * interaction it didn't have. Now only clickable tiles get the accent
 * treatment and a chart glyph; the rest render their hint in muted grey and
 * take no hover, pointer, or button role.
 */
function StatTile({
  label, value, clickable, active, onClick, hint,
}: {
  label: string; value: string; clickable?: boolean; active?: boolean; onClick?: () => void; hint?: string;
}) {
  if (!clickable) {
    return (
      <div className="debrief-stat-tile static">
        <span className="debrief-stat-label">{label}</span>
        <div className="debrief-stat-value">{value}</div>
        {hint && <div className="debrief-stat-hint muted">{hint}</div>}
      </div>
    );
  }
  return (
    <button
      type="button"
      className={`debrief-stat-tile clickable ${active ? 'active' : ''}`}
      onClick={onClick}
      aria-pressed={active}
    >
      <span className="debrief-stat-label">
        {label}
        <span className="debrief-stat-glyph" aria-hidden="true" />
      </span>
      <div className="debrief-stat-value">{value}</div>
      {hint && <div className="debrief-stat-hint">{hint}</div>}
    </button>
  );
}

/** One legend entry per distinct mode value actually present, in first-seen
 * order — colors already come from the backend (assigned dynamically, per
 * flight), so there's no frontend-side code/label dictionary to maintain. */
function dedupeModeLegend(segments: FlightModeSegment[]): { value: number | null; colorHex: string }[] {
  const seen = new Set<number | null>();
  const out: { value: number | null; colorHex: string }[] = [];
  for (const seg of segments) {
    if (seen.has(seg.value)) continue;
    seen.add(seg.value);
    out.push({ value: seg.value, colorHex: seg.colorHex });
  }
  return out;
}

/** hh:mm:ss, via the same helper the telemetry module's charts use.
 *
 * Replaces a hand-rolled version that rounded minutes independently of hours,
 * so a 1h59m30s flight rendered as "1:60:00" and a 59m55s flight as
 * "60 דקות". It also hard-coded ":00" for seconds, discarding the precision
 * the weight-on-wheels window now gives this figure. */
function formatDuration(sec: number): string {
  return formatSeconds(sec);
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec)) return '—';
  const d = new Date(sec * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
