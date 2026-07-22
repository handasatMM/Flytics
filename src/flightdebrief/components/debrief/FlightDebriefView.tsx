import { useRef, useState } from 'react';
import { StaticChart, downsamplePairs } from '../../../components/charts/base';
import { StaticMapCanvas } from '../map/StaticMapCanvas';
import { PHASE_COLORS, PHASE_LABELS } from '../../lib/flightPhases';
import { DISCONNECT_EVENT_LABEL } from '../../lib/eventLog';
import { PLATFORM_LABELS } from '../../lib/types';
import { downloadFlightReportPdf } from '../../lib/api';
import { captureFlightReportImages } from '../../lib/pdfExport';
import { TIME_AXIS } from '../../lib/chartAxis';
import type { FlightDebriefBundle, FlightModeSegment } from '../../lib/apiTypes';
import { EventLogTab } from './EventLogTab';
import { CommsTab } from './CommsTab';
import { ComponentsTab } from './ComponentsTab';
import { BatteryTab } from './BatteryTab';
import { FuelEngineTab } from './FuelEngineTab';
import type { ChartKind, ProfileMetric } from './chartKinds';

type Tab = 'overview' | 'eventlog' | 'comms' | 'components' | 'battery' | 'fuelengine';

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'נתוני גיחה' },
  { id: 'eventlog', label: 'לוג אירועים' },
  { id: 'comms', label: 'תקשורת' },
  { id: 'components', label: 'רכיבים' },
  { id: 'battery', label: 'סוללה' },
  { id: 'fuelengine', label: 'דלק ומנוע' },
];

const CHANNEL_TITLES: Record<'channel1' | 'channel2' | 'channel3', string> = {
  channel1: 'איכות תקשורת ערוץ 1 לאורך זמן',
  channel2: 'איכות תקשורת ערוץ 2 לאורך זמן',
  channel3: 'איכות תקשורת ערוץ 3 לאורך זמן',
};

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
  const [activeChart, setActiveChart] = useState<ChartKind>(null);
  const [profileMetrics, setProfileMetrics] = useState<Set<ProfileMetric>>(new Set());
  const [altitudeSourceId, setAltitudeSourceId] = useState(flight.raw.altitudeSeries[0]?.id);
  const [pdfState, setPdfState] = useState<'idle' | 'generating' | 'error'>('idle');
  const mapWrapperRef = useRef<HTMLDivElement>(null);

  const stats = flight.stats.overview;
  const segments = flight.stats.flightPhases;
  const modeSegments = flight.stats.flightModeSegments;

  const toggleProfileMetric = (metric: ProfileMetric) => {
    setActiveChart(null);
    setProfileMetrics((prev) => {
      const next = new Set(prev);
      if (next.has(metric)) next.delete(metric); else next.add(metric);
      return next;
    });
  };

  const selectChannel = (kind: ChartKind) => {
    setProfileMetrics(new Set());
    setActiveChart(kind);
  };

  const popoutVisible = profileMetrics.size > 0 || activeChart !== null;
  const popoutTitle = profileMetrics.size > 0
    ? (profileMetrics.has('altitude') && profileMetrics.has('speed')) ? 'גובה ומהירות לאורך זמן'
      : profileMetrics.has('altitude') ? 'גובה לאורך זמן'
      : 'מהירות לאורך זמן'
    : activeChart ? CHANNEL_TITLES[activeChart] : '';

  const handleDownloadPdf = async () => {
    setPdfState('generating');
    try {
      const images = await captureFlightReportImages(flight, mapWrapperRef.current);
      const blob = await downloadFlightReportPdf(flight, images);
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
          {pdfState === 'generating' ? 'מייצר PDF…' : pdfState === 'error' ? 'שגיאה — נסה שוב' : '📄 הורדת דוח PDF'}
        </button>
        <div className="spacer" />
        <div className="debrief-view-meta">
          <span>תאריך המראה: <b>{flight.meta.date} {formatTime(flight.raw.timeSec[0])}</b></span>
          <span>מספר זנב: <b>{flight.meta.tailNumber}</b></span>
          <span>סוג פלטפורמה: <b>{PLATFORM_LABELS[flight.meta.platformType]}</b></span>
        </div>
        <div className="brand">
          <img src="/top-logo.jpg" alt="" className="brand-logo-img" width={60} height={60} />
          <span className="brand-name">Flytics</span>
        </div>
      </div>

      <div className="debrief-map-area">
        <div ref={mapWrapperRef} style={{ width: '100%', height: '100%' }}>
          <StaticMapCanvas flight={flight} />
        </div>

        {popoutVisible && (
          <div className="debrief-chart-popout">
            <div className="debrief-chart-popout-title">{popoutTitle}</div>
            {profileMetrics.has('altitude') && flight.raw.altitudeSeries.length > 1 && (
              <div className="debrief-channel-tiles" style={{ marginBottom: 6 }}>
                {flight.raw.altitudeSeries.map((s) => (
                  <div
                    key={s.id}
                    className={`debrief-channel-tile ${altitudeSourceId === s.id ? 'active' : ''}`}
                    onClick={() => setAltitudeSourceId(s.id)}
                    role="button"
                  >
                    <div className="debrief-channel-label">{s.label}</div>
                  </div>
                ))}
              </div>
            )}
            <StaticChart height={320} option={buildPopoutChartOption(flight, activeChart, profileMetrics, altitudeSourceId)} />
          </div>
        )}

        <div className="debrief-tab-panel">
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
              <div className="debrief-stat-grid">
                <StatTile label="משך גיחה" value={formatDuration(stats.durationSec)} />
                <StatTile label="שעת נחיתה" value={formatTime(flight.raw.timeSec[flight.raw.timeSec.length - 1])} />
                <StatTile label="מרחק גיחה" value={`${stats.distanceKm.toFixed(0)} ק"מ`} />
                <StatTile
                  label="מהירות מרבית" value={`${stats.maxSpeedKmh.toFixed(0)} קמ"ש`}
                  clickable active={profileMetrics.has('speed')}
                  onClick={() => toggleProfileMetric('speed')}
                  hint={profileMetrics.has('speed') ? 'מוצג בגרף' : 'לחץ להצגת גרף'}
                />
                <StatTile label="מס ניתוקי תקשורת" value={`${stats.disconnectCount}`} />
                <StatTile label="כמות דלק בנחיתה" value={`${stats.fuelAtLandingL.toFixed(0)} L`} />
                <StatTile label="כמות דלק בהמראה" value={`${stats.fuelAtTakeoffL.toFixed(0)} L`} />
                <StatTile
                  label="גובה מרבי" value={`${stats.maxAltitudeFt.toFixed(0)} ft`}
                  clickable active={profileMetrics.has('altitude')}
                  onClick={() => toggleProfileMetric('altitude')}
                  hint={profileMetrics.has('altitude') ? 'מוצג בגרף' : 'לחץ להצגת גרף'}
                />
              </div>

              <div className="debrief-quality-card">
                <span className={`debrief-quality-icon ${stats.disconnectCount === 0 ? 'ok' : 'warn'}`}>
                  {stats.disconnectCount === 0 ? '✓' : '⚠'}
                </span>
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
            <CommsTab flight={flight} activeChart={activeChart} onToggleChart={selectChannel} />
          ) : tab === 'components' ? (
            <ComponentsTab flight={flight} />
          ) : tab === 'battery' ? (
            <BatteryTab flight={flight} />
          ) : (
            <FuelEngineTab flight={flight} />
          )}
        </div>
      </div>
    </div>
  );
}

function StatTile({
  label, value, clickable, active, onClick, hint,
}: {
  label: string; value: string; clickable?: boolean; active?: boolean; onClick?: () => void; hint?: string;
}) {
  return (
    <div
      className={`debrief-stat-tile ${clickable ? 'clickable' : ''} ${active ? 'active' : ''}`}
      onClick={clickable ? onClick : undefined}
      role={clickable ? 'button' : undefined}
    >
      <span className="debrief-stat-label">{label}</span>
      <div className="debrief-stat-value">{value}</div>
      {hint && <div className="debrief-stat-hint">{hint}</div>}
    </div>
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

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:00` : `${m} דקות`;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec)) return '—';
  const d = new Date(sec * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Builds the popout chart option for whichever tile/channel is currently selected.
 * `profileMetrics` (altitude/speed toggled independently from the Overview tab) takes
 * priority over `activeChart` (comms-channel selection) — the two are kept mutually
 * exclusive by the caller, but checking metrics first keeps this function correct even
 * if that ever changes. */
function buildPopoutChartOption(
  flight: FlightDebriefBundle,
  activeChart: ChartKind,
  profileMetrics: Set<ProfileMetric>,
  altitudeSourceId?: string,
) {
  const times = Float64Array.from(flight.raw.timeSec, (t) => t * 1000);

  if (profileMetrics.size > 0) {
    const showAltitude = profileMetrics.has('altitude');
    const showSpeed = profileMetrics.has('speed');
    const altitudeValues = flight.raw.altitudeSeries.find((s) => s.id === altitudeSourceId)?.values ?? flight.raw.altitude;
    const altitudeColor = '#2ecc71';
    const speedColor = '#3498db';

    const yAxis: Record<string, unknown>[] = [];
    const series: Record<string, unknown>[] = [];
    if (showAltitude) {
      series.push({
        name: 'גובה', type: 'line' as const, showSymbol: false, smooth: true, yAxisIndex: yAxis.length,
        lineStyle: { color: altitudeColor },
        data: downsamplePairs(times, altitudeValues),
      });
      yAxis.push({ type: 'value' as const, name: 'ft', position: 'left' as const, axisLine: { lineStyle: { color: altitudeColor } } });
    }
    if (showSpeed) {
      series.push({
        name: 'מהירות', type: 'line' as const, showSymbol: false, smooth: true, yAxisIndex: yAxis.length,
        lineStyle: { color: speedColor },
        data: downsamplePairs(times, flight.raw.speedKmh),
      });
      yAxis.push({ type: 'value' as const, name: 'קמ"ש', position: showAltitude ? 'right' as const : 'left' as const, axisLine: { lineStyle: { color: speedColor } } });
    }
    const bothShown = showAltitude && showSpeed;

    return {
      grid: { bottom: bothShown ? 56 : 32 },
      xAxis: TIME_AXIS,
      yAxis,
      ...(bothShown ? { legend: { data: ['גובה', 'מהירות'], bottom: 4 } } : {}),
      series,
    };
  }

  const kind = activeChart as NonNullable<ChartKind>;
  const isChannel = kind === 'channel1' || kind === 'channel2' || kind === 'channel3';

  // Reference lines for the overall (channel-1-defined) disconnection instants, shown
  // on any channel's chart so a dip can be read against the flight's real event log —
  // pulled from the already-computed event log rather than recomputing.
  const markLineData = isChannel
    ? flight.stats.eventLog
        .filter((ev) => ev.label === DISCONNECT_EVENT_LABEL)
        .map((ev) => ({
          xAxis: ev.timeSec * 1000,
          lineStyle: { color: '#e74c3c', type: 'dashed' as const, width: 1 },
          label: { show: false },
        }))
    : [];

  const values = kind === 'channel1' ? flight.raw.channel1Quality
    : kind === 'channel2' ? flight.raw.channel2Quality
    : flight.raw.channel3Quality;
  const color = '#9b59b6';

  return {
    xAxis: TIME_AXIS,
    yAxis: { type: 'value' as const },
    series: [{
      type: 'line' as const, showSymbol: false, smooth: true,
      lineStyle: { color },
      areaStyle: { color: `${color}26` },
      data: downsamplePairs(times, values),
      ...(markLineData.length > 0 ? { markLine: { symbol: ['none', 'none'], data: markLineData } } : {}),
    }],
  };
}
