import { useMemo, useState } from 'react';
import { haversineKm } from '../../../lib/geo/distance';
import { computeDisconnectionEvents } from '../../../lib/analysis/disconnections';
import { StaticChart, downsamplePairs } from '../../../components/charts/base';
import { StaticMapCanvas } from '../map/StaticMapCanvas';
import { computeFlightPhaseSegments, PHASE_COLORS, PHASE_LABELS } from '../../lib/flightPhases';
import { DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD } from '../../lib/commsConfig';
import { fuelTankCapacityL } from '../../lib/fuelEngineStats';
import { PLATFORM_LABELS, type FlightDebriefDataset } from '../../lib/types';
import { EventLogTab } from './EventLogTab';
import { CommsTab } from './CommsTab';
import { ComponentsTab } from './ComponentsTab';
import { BatteryTab } from './BatteryTab';
import { FuelEngineTab } from './FuelEngineTab';
import type { ChartKind } from './chartKinds';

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
  flight: FlightDebriefDataset;
  onBack: () => void;
};

/**
 * The debrief report shell: static full-route map + a tabbed side panel.
 * Only "נתוני גיחה" is built out — the rest are placeholders until their
 * designs arrive, but the tab strip already reflects the full report structure.
 */
export function FlightDebriefView({ flight, onBack }: Props) {
  const [tab, setTab] = useState<Tab>('overview');
  const [activeChart, setActiveChart] = useState<ChartKind>(null);

  const stats = useMemo(() => computeOverviewStats(flight), [flight]);
  const segments = useMemo(
    () => computeFlightPhaseSegments(flight.raw.altitude, flight.raw.timeSec),
    [flight],
  );

  return (
    <div className="debrief-root" dir="rtl">
      <div className="debrief-view-header">
        <button type="button" className="debrief-back-btn" onClick={onBack}>חזרה לחיפוש</button>
        <span className="debrief-view-title">נתוני טיסה</span>
        <div className="spacer" />
        <div className="debrief-view-meta">
          <span>תאריך המראה: <b>{flight.meta.date} {formatTime(flight.raw.timeSec[0])}</b></span>
          <span>מספר זנב: <b>{flight.meta.tailNumber}</b></span>
          <span>סוג פלטפורמה: <b>{PLATFORM_LABELS[flight.meta.platformType]}</b></span>
        </div>
      </div>

      <div className="debrief-map-area">
        <StaticMapCanvas flight={flight} />

        {activeChart && (
          <div className="debrief-chart-popout">
            <div className="debrief-chart-popout-title">
              {activeChart === 'speed' ? 'מהירות לאורך זמן'
                : activeChart === 'altitude' ? 'גובה לאורך זמן'
                : CHANNEL_TITLES[activeChart]}
            </div>
            <StaticChart height={160} option={buildPopoutChartOption(flight, activeChart)} />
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
                  clickable active={activeChart === 'speed'}
                  onClick={() => setActiveChart(activeChart === 'speed' ? null : 'speed')}
                  hint={activeChart === 'speed' ? 'מוצג בגרף' : 'לחץ להצגת גרף'}
                />
                <StatTile label="מס ניתוקי תקשורת" value={`${stats.disconnectCount}`} />
                <StatTile label="כמות דלק בנחיתה" value={`${stats.fuelAtLandingL.toFixed(0)} L`} />
                <StatTile label="כמות דלק בהמראה" value={`${stats.fuelAtTakeoffL.toFixed(0)} L`} />
                <StatTile
                  label="גובה מרבי" value={`${stats.maxAltitudeFt.toFixed(0)} ft`}
                  clickable active={activeChart === 'altitude'}
                  onClick={() => setActiveChart(activeChart === 'altitude' ? null : 'altitude')}
                  hint={activeChart === 'altitude' ? 'מוצג בגרף' : 'לחץ להצגת גרף'}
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
            </div>
          ) : tab === 'eventlog' ? (
            <EventLogTab flight={flight} />
          ) : tab === 'comms' ? (
            <CommsTab flight={flight} activeChart={activeChart} onToggleChart={setActiveChart} />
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

function computeOverviewStats(flight: FlightDebriefDataset) {
  const { lat, lon, altitude, speedKmh, fuelPercent, channel1Quality, timeSec } = flight.raw;
  let distanceKm = 0;
  let lastLat = NaN, lastLon = NaN;
  let maxAltitudeFt = -Infinity;
  let maxSpeedKmh = -Infinity;

  for (let i = 0; i < lat.length; i++) {
    if (Number.isFinite(lat[i]) && Number.isFinite(lon[i])) {
      if (Number.isFinite(lastLat)) distanceKm += haversineKm(lastLat, lastLon, lat[i], lon[i]);
      lastLat = lat[i]; lastLon = lon[i];
    }
    if (altitude[i] > maxAltitudeFt) maxAltitudeFt = altitude[i];
    if (speedKmh[i] > maxSpeedKmh) maxSpeedKmh = speedKmh[i];
  }

  const disconnectCount = computeDisconnectionEvents(
    channel1Quality, lat, lon, timeSec, DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD,
  ).length;

  const capacityL = fuelTankCapacityL(flight);

  return {
    durationSec: flight.meta.durationSec,
    distanceKm,
    maxAltitudeFt: Number.isFinite(maxAltitudeFt) ? maxAltitudeFt : 0,
    maxSpeedKmh: Number.isFinite(maxSpeedKmh) ? maxSpeedKmh : 0,
    fuelAtLandingL: (fuelPercent.length ? fuelPercent[fuelPercent.length - 1] : 0) / 100 * capacityL,
    fuelAtTakeoffL: (fuelPercent.length ? fuelPercent[0] : 0) / 100 * capacityL,
    disconnectCount,
  };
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

/** Builds the popout chart option for whichever tile/channel is currently selected. */
function buildPopoutChartOption(flight: FlightDebriefDataset, kind: NonNullable<ChartKind>) {
  const times = Float64Array.from(flight.raw.timeSec, (t) => t * 1000);
  const isChannel = kind === 'channel1' || kind === 'channel2' || kind === 'channel3';
  const values = kind === 'speed' ? flight.raw.speedKmh
    : kind === 'altitude' ? flight.raw.altitude
    : kind === 'channel1' ? flight.raw.channel1Quality
    : kind === 'channel2' ? flight.raw.channel2Quality
    : flight.raw.channel3Quality;
  const color = kind === 'speed' ? '#3498db' : kind === 'altitude' ? '#2ecc71' : '#9b59b6';

  // Reference lines for the overall (channel-1-defined) disconnection instants, shown
  // on any channel's chart so a dip can be read against the flight's real event log.
  const markLineData = isChannel
    ? computeDisconnectionEvents(
        flight.raw.channel1Quality, flight.raw.lat, flight.raw.lon, flight.raw.timeSec,
        DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD,
      ).map((ev) => ({
        xAxis: ev.timeSec * 1000,
        lineStyle: { color: '#e74c3c', type: 'dashed' as const, width: 1 },
        label: { show: false },
      }))
    : [];

  return {
    xAxis: { type: 'time' as const },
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
