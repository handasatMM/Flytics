import { useCallback, useEffect, useRef, useState } from 'react';
import type { Map as LeafletMap } from 'leaflet';
import { StaticMapCanvas } from '../map/StaticMapCanvas';
import { AiExploreButton } from '../AiExploreButton';
import { PHASE_COLORS, PHASE_LABELS } from '../../lib/flightPhases';
import { platformLabel } from '../../lib/types';
import { downloadFlightReportPdf, fetchReportMapSource } from '../../lib/api';
import { captureFlightReport, reportChaptersFor, type ReportChapter } from '../../lib/pdfExport';
import { fetchCodebook, type Codebook } from '../../lib/columnCodebook';
import type { MapLayerHandle } from '../../../lib/mapWmsLayer';
import { formatSeconds } from '../../../lib/geo/time';
import type { FlightDebriefBundle, FlightModeSegment } from '../../lib/apiTypes';
import { EventLogTab } from './EventLogTab';
import { CommsTab } from './CommsTab';
import type { CommsSubTab } from './CommsTab';
import { PersonalDashboardTab } from './personalDashboard/PersonalDashboardTab';
import { useDashboardPanelWidth } from './personalDashboard/useDashboardPanelWidth';
import { isSahronFlight } from '../../../sahron/lib/types';
import { EngineTab } from '../../../sahron/components/EngineTab';
import { FuelSystemTab } from '../../../sahron/components/FuelSystemTab';
import { MassBalanceTab } from '../../../sahron/components/MassBalanceTab';
import { AirDataTab } from '../../../sahron/components/AirDataTab';
import { ProfileChartPanel } from './ProfileChartPanel';
import type { ChartMetric } from './chartKinds';
import { ManagerButton } from '../../../access/ManagerButton';
import { DEFAULT_PLATFORM, normalizePlatformId } from '../../lib/platformIds';

/** Formats an optional stat: a dash when the source column wasn't present, so
 * a missing reading is never shown as a real measurement of zero. */
function optional(value: number | null | undefined, digits: number, unit: string): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${value.toFixed(digits)} ${unit}`;
}

type Tab =
  | 'overview' | 'eventlog' | 'comms' | 'navigation' | 'maatadim' | 'personaldashboard'
  // סהרון only — see SAHRON_TABS below.
  | 'engine' | 'fuelsystem' | 'massbalance' | 'airdata';

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'נתוני גיחה' },
  { id: 'eventlog', label: 'לוג אירועים' },
  { id: 'comms', label: 'תקשורת' },
  { id: 'navigation', label: 'ניווט' },
  { id: 'maatadim', label: 'מטע"דים' },
  { id: 'personaldashboard', label: 'דאשבורד אישי' },
];

/**
 * סהרון's tabs, which are not שובל's.
 *
 * The comms tabs are dropped rather than shown empty: the סהרון export has no
 * channel-quality, link-loss or satellite columns at all, so "תקשורת" could
 * only ever display zeros, and a zero reads as a measurement. The same goes
 * for מטע"דים and ניווט, which are placeholders for שובל and have no סהרון
 * content pending either.
 *
 * In their place are the four subjects this source does carry in depth and
 * שובל has no columns for — the engine, the fuel system, weight and balance,
 * and air data. See src/sahron/lib/schema/roles.ts for the column mapping
 * these rest on.
 */
/**
 * What סהרון's three phase slots actually mean.
 *
 * The slots are shared with שובל, whose source reports its own flight modes
 * and so labels them generically. סהרון has no flight-mode column; its phases
 * are derived from the barometric climb rate, so they have real names and
 * calling them "מצב טיסה 1" would be hiding information the data does carry.
 */
const SAHRON_PHASE_LABELS: Record<1 | 2 | 3, string> = {
  1: 'נסיקה',
  2: 'טיסה אופקית',
  3: 'נחיתה',
};

const SAHRON_TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'נתוני גיחה' },
  { id: 'eventlog', label: 'לוג אירועים' },
  { id: 'engine', label: 'מנוע' },
  { id: 'fuelsystem', label: 'מערכת דלק' },
  { id: 'airdata', label: 'אוויר ורוח' },
  { id: 'massbalance', label: 'משקל ומאזן' },
  { id: 'personaldashboard', label: 'דאשבורד אישי' },
];

type Props = {
  flight: FlightDebriefBundle;
  onBack: () => void;
  /** Opens the dictionaries. The button that calls it hides itself for
   * anyone without access, so this is often never invoked. */
  onOpenDictionary: () => void;
};

/**
 * The debrief report shell: static full-route map + a tabbed side panel.
 * `flight` is a fully pre-computed bundle (from the backend for an uploaded
 * CSV, or built client-side for a demo flight) — this view and every tab only
 * ever render, never compute.
 */
export function FlightDebriefView({ flight, onBack, onOpenDictionary,
}: Props) {
  const [tab, setTab] = useState<Tab>('overview');
  const [commsSubTab, setCommsSubTab] = useState<CommsSubTab>('main');
  // A סהרון flight carries its own analysis and so gets its own tab set; every
  // other platform is unaffected.
  const sahron = isSahronFlight(flight) ? flight : null;
  const tabs = sahron ? SAHRON_TABS : TABS;
  const [profileMetrics, setProfileMetrics] = useState<Set<ChartMetric>>(new Set());
  // Raw columns the user added to the pop-out graph on top of the tile metrics.
  const [chartExtraColumns, setChartExtraColumns] = useState<string[]>([]);
  const [altitudeSourceId, setAltitudeSourceId] = useState(flight.raw.altitudeSeries[0]?.id);
  const [pdfState, setPdfState] = useState<'idle' | 'generating' | 'error'>('idle');
  // Index into flight.stats.eventLog for the row selected in EventLogTab, or
  // null for none. Cleared on leaving the event-log tab or switching flights
  // so a stale marker never lingers on the map somewhere the operator isn't
  // looking.
  const [selectedEventIndex, setSelectedEventIndex] = useState<number | null>(null);
  // The personal dashboard's click-to-filter instant — owned here since both
  // the always-visible map AND the dashboard's own graph cards can set it,
  // and the map should only react to clicks while that tab is actually open.
  const [selectedTimeSec, setSelectedTimeSec] = useState<number | null>(null);
  // The personal dashboard's time window — a live view filter, not part of a
  // saved dashboard. Owned here because the map greys the route outside it.
  const [dashboardRangeSec, setDashboardRangeSec] = useState<readonly [number, number] | null>(null);
  useEffect(() => { setDashboardRangeSec(null); }, [flight]);
  const mapAreaRef = useRef<HTMLDivElement>(null);
  const tabPanelRef = useRef<HTMLDivElement>(null);
  const dashboardPanel = useDashboardPanelWidth(mapAreaRef, tabPanelRef);
  const dashboardOpen = tab === 'personaldashboard';
  // 0..1. Only covers the client-side capture phase (map + charts) — that is
  // where nearly all the wall-clock time actually goes (see pdfExport.ts);
  // the one network request afterward is comparatively quick and has no
  // progress signal of its own to report.
  const [pdfProgress, setPdfProgress] = useState(0);
  // Which report chapters to include — the flight's own tabs (סהרון's differ
  // from שובל's), all checked by default, so clicking the download button
  // straight away still produces the full report.
  const reportChapters = reportChaptersFor(flight);
  const [pdfChapters, setPdfChapters] = useState<Set<ReportChapter>>(
    () => new Set(reportChapters.map((c) => c.id)),
  );
  useEffect(() => {
    setPdfChapters(new Set(reportChaptersFor(flight).map((c) => c.id)));
  }, [flight]);
  const [chaptersOpen, setChaptersOpen] = useState(false);
  const chaptersRef = useRef<HTMLDivElement>(null);
  const [codebook, setCodebook] = useState<Codebook>({});
  useEffect(() => {
    fetchCodebook(normalizePlatformId(flight.meta.platformType) ?? DEFAULT_PLATFORM).then(setCodebook);
  }, [flight.meta.platformType]);
  // The codebook is keyed by raw column name (any DB column, not just a
  // mapped role — see lib/columnCodebook.ts). The flight-mode legend reads
  // `raw.flightMode`, a ROLE's value, so it resolves that role's currently-
  // mapped column here first — via THIS flight's own mapping, not a fresh
  // fetch, so the legend never disagrees with the file it was built from.
  const flightModeColumn = Object.entries(flight.meta.mapping?.roleByColumn ?? {})
    .find(([, roleId]) => roleId === 'flightMode')?.[0];
  const mapWrapperRef = useRef<HTMLDivElement>(null);
  // The live Leaflet instance, so the PDF export can project coordinates with
  // the map's own transform instead of screenshotting its SVG overlay.
  const mapInstanceRef = useRef<LeafletMap | null>(null);
  // The matching handle onto the configured basemaps, so the PDF export can
  // temporarily force whichever one the admin page's report setting names.
  const mapLayersRef = useRef<MapLayerHandle | null>(null);

  const stats = flight.stats.overview;
  const segments = flight.stats.flightPhases;
  const modeSegments = flight.stats.flightModeSegments;
  /** The flight mode picked in the legend, or null. Clicking the same one
   * again clears it, so the legend is a toggle rather than a trap - there is
   * no other way back to "show me everything". */
  const [highlightedMode, setHighlightedMode] = useState<number | null>(null);

  useEffect(() => { setSelectedEventIndex(null); }, [flight]);
  useEffect(() => { setSelectedTimeSec(null); }, [flight]);

  // Closes the chapters popover on any click outside it — same behavior as
  // a native <select>, so it doesn't stay stuck open once the operator has
  // made their choice and moved on.
  useEffect(() => {
    if (!chaptersOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (chaptersRef.current && !chaptersRef.current.contains(e.target as Node)) setChaptersOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [chaptersOpen]);

  const toggleChapter = useCallback((id: ReportChapter) => {
    setPdfChapters((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);
  useEffect(() => { if (tab !== 'eventlog') setSelectedEventIndex(null); }, [tab]);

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
    setPdfProgress(0);
    try {
      // No longer drives the map through each comms tab: the basemap is
      // rasterised once and every trail is drawn onto a copy of it, so the
      // view stays put and three full-viewport captures are avoided. Charts
      // now capture concurrently rather than one after another (see
      // pdfExport.ts) — the progress callback fires as each one finishes,
      // in whatever order they actually settle.
      // Fetched fresh on every export rather than cached, so a setting the
      // operator just changed on the admin page takes effect immediately.
      const reportMapSource = await fetchReportMapSource().catch(() => null);
      const payload = await captureFlightReport(
        flight, mapWrapperRef.current, mapInstanceRef.current,
        (done, total) => setPdfProgress(done / total),
        { layers: mapLayersRef.current, forceBaseName: reportMapSource },
        pdfChapters,
      );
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
        {/* Navigation, not an action like the two beside it - styled as a quiet
            ghost button with a leading arrow so it reads as "leave this screen"
            rather than as a third thing to do to the flight. */}
        <button type="button" className="back-btn debrief-back-btn" onClick={onBack}>
          <span className="debrief-back-arrow" aria-hidden="true">→</span>
          חזור
        </button>
        <div className="pdf-export-control">
          {/* One control, not two. Picking chapters and producing the report
              are one decision, so the button opens the chapter list and the
              list carries its own "הפק" — rather than making the operator
              choose in one button and commit in another. */}
          <div className="pdf-export-buttons" ref={chaptersRef}>
            <button
              type="button"
              className="back-btn pdf-export-btn"
              onClick={() => setChaptersOpen((o) => !o)}
              aria-expanded={chaptersOpen}
              aria-haspopup="true"
              disabled={pdfState === 'generating'}
            >
              {pdfState === 'generating'
                ? `מייצר PDF… ${Math.round(pdfProgress * 100)}%`
                : pdfState === 'error' ? 'שגיאה — נסה שוב' : 'הורדת דוח PDF'}
              {pdfState !== 'generating' && (
                <span className="pdf-export-caret" aria-hidden="true">▾</span>
              )}
            </button>
            {chaptersOpen && pdfState !== 'generating' && (
              <div className="pdf-chapters-popover">
                {reportChapters.map((ch) => (
                  <label key={ch.id} className="pdf-chapter-option">
                    <input
                      type="checkbox"
                      checked={pdfChapters.has(ch.id)}
                      onChange={() => toggleChapter(ch.id)}
                    />
                    {ch.label}
                  </label>
                ))}
                <button
                  type="button"
                  className="pdf-chapters-generate"
                  onClick={() => { setChaptersOpen(false); void handleDownloadPdf(); }}
                  disabled={pdfChapters.size === 0}
                  title={pdfChapters.size === 0 ? 'יש לבחור לפחות פרק אחד' : undefined}
                >
                  הפק
                </button>
              </div>
            )}
          </div>
          {pdfState === 'generating' && (
            <div className="pdf-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pdfProgress * 100)}>
              <div className="pdf-progress-fill" style={{ width: `${Math.round(pdfProgress * 100)}%` }} />
            </div>
          )}
        </div>
        <AiExploreButton />
        <div className="spacer" />
        <div className="debrief-view-meta">
          {/* A row-keyed flight's first sample is row 0, not a time of day — read
              as a clock it printed the epoch in the local zone. The date
              still comes from the source's own clock and is meaningful. */}
          <span>תאריך המראה: <b>{sahron ? flight.meta.date : `${flight.meta.date} ${formatTime(flight.raw.timeSec[0])}`}</b></span>
          <span>מספר זנב: <b>{flight.meta.tailNumber}</b></span>
          <span>סוג פלטפורמה: <b>{platformLabel(flight.meta.platformType)}</b></span>
          <span>
            שורות:{' '}
            <b>
              {flight.meta.sourceTotalRowCount != null
                ? `${flight.meta.rowCount.toLocaleString('he-IL')} מתוך ${flight.meta.sourceTotalRowCount.toLocaleString('he-IL')}`
                : flight.meta.rowCount.toLocaleString('he-IL')}
            </b>
            {/* A truncated flight must never pass for a whole one. The exact
                total is no longer fetched (it cost a second full query), so
                this says what matters: there was more. */}
            {flight.meta.truncated && (
              <span className="debrief-truncated-note"> · נקטע במגבלת השורות</span>
            )}
          </span>
        </div>
        <ManagerButton module="flightdebrief" onOpenDictionary={onOpenDictionary} />
        <div className="brand">
          <img src="/top-logo.jpg" alt="" className="brand-logo-img" width={60} height={60} />
          <span className="brand-name">Flytics</span>
        </div>
      </div>

      <div className="debrief-map-area" ref={mapAreaRef}>
        <div ref={mapWrapperRef} style={{ width: '100%', height: '100%' }}>
          <StaticMapCanvas
            flight={flight}
            commsMode={tab === 'comms' ? commsSubTab : null}
            selectedEvent={selectedEventIndex != null ? flight.stats.eventLog[selectedEventIndex] : null}
            onMapReady={(map, layers) => { mapInstanceRef.current = map; mapLayersRef.current = layers; }}
            // Only wired up on the personal dashboard tab — on every other tab
            // the map keeps its existing behaviour untouched.
            selectedTimeSec={tab === 'personaldashboard' ? selectedTimeSec : null}
            onSelectTime={tab === 'personaldashboard' ? setSelectedTimeSec : undefined}
            highlightedMode={highlightedMode}
            timeRangeSec={tab === 'personaldashboard' ? dashboardRangeSec : null}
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
            // The panel is visible precisely while it has something to draw,
            // so closing it means dropping what it is drawing. A tile click
            // brings it straight back.
            onClose={() => { setProfileMetrics(new Set()); setChartExtraColumns([]); }}
          />
        )}

        {dashboardOpen && (
          <div
            className={`debrief-panel-resizer${dashboardPanel.dragging ? ' dragging' : ''}`}
            style={dashboardPanel.width !== null
              ? { insetInlineStart: `calc(1.25rem + ${dashboardPanel.width}px - 5px)` }
              : undefined}
            title="גרירה להרחבת הדאשבורד · לחיצה כפולה: מסך כמעט מלא / רגיל"
            {...dashboardPanel.handleProps}
          />
        )}
        <div
          ref={tabPanelRef}
          className={`debrief-tab-panel${dashboardOpen ? ' wide' : ''}${dashboardPanel.dragging ? ' resizing' : ''}`}
          style={dashboardOpen && dashboardPanel.width !== null ? { width: dashboardPanel.width } : undefined}
        >
          <div className="dialog-tabs">
            {tabs.map((t) => (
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
              {/* Not for סהרון: its registry has no weight-on-wheels role at all,
                  so the note could never be acted on and only read as a
                  misconfiguration on every flight. */}
              {!stats.windowFromWow && !sahron && (
                <div className="debrief-window-note">
                  לא שויכה עמודת "משקל על גלגלים" — הנתונים מחושבים על כל הקובץ ולא על זמן האוויר בלבד.
                </div>
              )}

              <div className="debrief-stat-grid">
                <StatTile
                  // A row-keyed platform has no elapsed-time span to report —
                  // its samples are counted, not clocked (see xAxisMode.ts).
                  label={sahron ? 'אורך גיחה' : 'משך גיחה'}
                  value={sahron
                    ? `${stats.rowCount.toLocaleString('he-IL')} שורות`
                    : formatDuration(stats.durationSec)}
                  hint={sahron
                    ? `שורה ${Math.round(stats.takeoffTimeSec).toLocaleString('he-IL')}`
                      + ` – ${Math.round(stats.landingTimeSec).toLocaleString('he-IL')}`
                    : (stats.windowFromWow
                      ? `${formatTime(stats.landingTimeSec)} ← ${formatTime(stats.takeoffTimeSec)}`
                      : 'כל הקובץ')}
                />
                <StatTile
                  label="גובה מקסימלי" value={`${stats.maxAltitudeFt.toFixed(0)} ft`}
                  clickable active={profileMetrics.has('altitude')}
                  onClick={() => toggleProfileMetric('altitude')}
                  hint={profileMetrics.has('altitude') ? 'מוצג בגרף' : 'לחץ להצגת גרף'}
                />
                <StatTile
                  label="מהירות קרקעית ממוצעת"
                  value={optional(stats.avgGroundSpeedKmh, 0, 'קשר')}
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
                {/* Both withheld by design for סהרון — a per-hour rate needs a clock
                    the row-keyed platform does not use, and the source has no
                    litres-remaining column — so they could only ever show a
                    dash. The figures it does have are in the fuel-system tab. */}
                {!sahron && (
                <StatTile
                  label="צריכת דלק ממוצעת"
                  value={optional(stats.avgFuelConsumptionLph, 1, 'L/h')}
                  clickable={stats.avgFuelConsumptionLph != null}
                  active={profileMetrics.has('fuelRate')}
                  onClick={() => toggleProfileMetric('fuelRate')}
                  hint={stats.avgFuelConsumptionLph == null ? undefined
                    : profileMetrics.has('fuelRate') ? 'קצב הצריכה מוצג בגרף' : 'לחץ להצגת קצב הצריכה'}
                />
                )}
                {!sahron && (
                <StatTile
                  label="כמות דלק בנחיתה" value={optional(stats.fuelAtLandingL, 1, 'L')}
                  clickable={stats.fuelAtLandingL != null}
                  active={profileMetrics.has('fuel')}
                  onClick={() => toggleProfileMetric('fuel')}
                  hint={stats.fuelAtLandingL == null ? undefined
                    : profileMetrics.has('fuel') ? 'מפלס הדלק מוצג בגרף' : 'לחץ להצגת מפלס הדלק'}
                />
                )}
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
                  className={`debrief-quality-icon ${flight.stats.exceedances.length === 0 ? 'ok' : 'warn'}`}
                  aria-hidden="true"
                />
                <div className="debrief-quality-text">
                  <span className="debrief-quality-label">חריגות בגיחה</span>
                  {/* Text only, exceedances only — what crossed its limit and
                      by how much, nothing else. Genuinely blank (no
                      placeholder sentence) when nothing exceeded. Each line
                      is also its own clickable row in לוג אירועים, with a
                      map marker. */}
                  {flight.stats.exceedances.map((ev, i) => (
                    <span className="debrief-quality-value" key={i}>{ev.label}</span>
                  ))}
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
                  <div className={`debrief-phases-legend ${highlightedMode !== null ? 'has-selection' : ''}`}>
                    {dedupeModeLegend(modeSegments).map(({ value, colorHex }) => (
                      <span
                        key={value ?? 'gap'}
                        className={`debrief-phases-legend-item ${highlightedMode === value ? 'active' : ''}`}
                        role="button"
                        tabIndex={0}
                        title="הדגשת המצב על המפה"
                        onClick={() => setHighlightedMode((cur) => (cur === value ? null : value))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setHighlightedMode((cur) => (cur === value ? null : value));
                          }
                        }}
                      >
                        <span className="debrief-phases-legend-swatch" style={{ background: colorHex }} />
                        {/* Admin-defined dictionary label when one is set for
                            this value on the mapped flight-mode column (see
                            PlatformMappingPage's "מילון" tab) — "מצב <n>"
                            otherwise, same as before the dictionary existed.
                            Not translateValue()'s own bare-number fallback:
                            this legend's fallback has always been "מצב <n>",
                            not the raw value alone. */}
                        {value === null
                          ? '—'
                          : (flightModeColumn && codebook[flightModeColumn]?.[String(value)]) || `מצב ${value}`}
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
                  <div className="debrief-phases-legend">
                    {[1, 2, 3].map((p) => (
                      <span key={p} className="debrief-phases-legend-item">
                        <span className="debrief-phases-legend-swatch" style={{ background: PHASE_COLORS[p as 1 | 2 | 3] }} />
                        {(sahron ? SAHRON_PHASE_LABELS : PHASE_LABELS)[p as 1 | 2 | 3]}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : tab === 'eventlog' ? (
            <EventLogTab flight={flight} selectedIndex={selectedEventIndex} onSelectEvent={setSelectedEventIndex} />
          ) : tab === 'comms' ? (
            <CommsTab
              flight={flight}
              commsSubTab={commsSubTab}
              onSelectCommsSubTab={setCommsSubTab}
            />
          ) : tab === 'personaldashboard' ? (
            <PersonalDashboardTab
              flight={flight}
              selectedTimeSec={selectedTimeSec}
              onSelectTime={setSelectedTimeSec}
              onClearSelectedTime={() => setSelectedTimeSec(null)}
              rangeSec={dashboardRangeSec}
              onRangeChange={setDashboardRangeSec}
            />
          ) : sahron && tab === 'engine' ? (
            <EngineTab flight={sahron} />
          ) : sahron && tab === 'fuelsystem' ? (
            <FuelSystemTab flight={sahron} />
          ) : sahron && tab === 'airdata' ? (
            <AirDataTab flight={sahron} />
          ) : sahron && tab === 'massbalance' ? (
            <MassBalanceTab flight={sahron} />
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
