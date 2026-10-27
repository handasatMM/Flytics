import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import { StaticChart } from '../charts/base';
import { computeDisconnectionEvents, DISCONNECT_COMPARISONS, type DisconnectComparison } from '../../lib/analysis/disconnections';
import {
  buildDisconnectionDashboardStats,
  type DisconnectionDashboardEvent,
} from '../../lib/analysis/disconnectionDashboard';

type Entity = {
  id: string;
  label: string;
  raw: { lat: Float64Array; lon: Float64Array; timeSec: Float64Array };
  meta: { durationSec: number };
};

type Props<T extends Entity> = {
  aircraftList: T[];
  /** Resolves the currently-configured disconnect parameter's values for one aircraft. */
  valueGetter: (a: T) => Float32Array | Float64Array;
  /** Resolves an altitude series for one aircraft, for the altitude-band chart. */
  altitudeGetter: (a: T) => Float32Array | Float64Array;
  comparison: DisconnectComparison;
  threshold: number;
  /** Human label for the configured parameter, e.g. "UAV Es/No" — shown in the definition line. */
  fieldLabel: string;
  fieldUnit: string;
};

/**
 * Fleet-wide disconnections dashboard: reruns the SAME disconnection detection the map's
 * red dots use (same field/comparison/threshold the user picked in the TopStrip), then
 * aggregates every detected event across all visible aircraft into summary tiles,
 * distribution charts, and plain-language insight cards.
 *
 * Generic over the dataset type so it's shared verbatim between the satellite-comms and
 * Supernova analysis panels — each just passes its own field-registry getters.
 */
export function DisconnectionsDashboard<T extends Entity>({
  aircraftList, valueGetter, altitudeGetter, comparison, threshold, fieldLabel, fieldUnit,
}: Props<T>) {
  const events = useMemo<DisconnectionDashboardEvent[]>(() => {
    const out: DisconnectionDashboardEvent[] = [];
    for (const a of aircraftList) {
      const raw = computeDisconnectionEvents(
        valueGetter(a), a.raw.lat, a.raw.lon, a.raw.timeSec, comparison, threshold, altitudeGetter(a),
      );
      for (const ev of raw) {
        out.push({
          aircraftId: a.id,
          aircraftLabel: a.label,
          timeSec: ev.timeSec,
          durationSec: Math.max(0, ev.endTimeSec - ev.timeSec),
          altitude: ev.altitude,
        });
      }
    }
    return out;
  }, [aircraftList, valueGetter, altitudeGetter, comparison, threshold]);

  const aircraftMeta = useMemo(() => aircraftList.map((a) => ({ id: a.id, label: a.label })), [aircraftList]);
  const totalFlightSec = useMemo(() => aircraftList.reduce((s, a) => s + a.meta.durationSec, 0), [aircraftList]);

  const stats = useMemo(
    () => buildDisconnectionDashboardStats(events, aircraftMeta, totalFlightSec),
    [events, aircraftMeta, totalFlightSec],
  );

  const hourlyOpt = useMemo<EChartsOption>(() => ({
    grid: { left: 40, right: 16, top: 16, bottom: 32 },
    xAxis: {
      type: 'category',
      data: stats.hourly.map((h) => `${String(h.hour).padStart(2, '0')}:00`),
      axisLabel: { color: '#94a3b8', interval: 1 },
      splitLine: { show: false },
    },
    yAxis: { type: 'value', minInterval: 1, axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: '#1f2937' } } },
    tooltip: { trigger: 'axis' },
    series: [{
      type: 'line',
      data: stats.hourly.map((h) => h.count),
      symbolSize: 8,
      itemStyle: { color: '#3498db' },
      lineStyle: { color: '#3498db', width: 2 },
    }],
  }), [stats.hourly]);

  const durationOpt = useMemo<EChartsOption>(() => ({
    grid: { left: 40, right: 16, top: 16, bottom: 32 },
    xAxis: { type: 'category', data: stats.durationBuckets.map((b) => b.label), axisLabel: { color: '#94a3b8' }, splitLine: { show: false } },
    yAxis: { type: 'value', minInterval: 1, axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: '#1f2937' } } },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    series: [{ type: 'bar', data: stats.durationBuckets.map((b) => b.count), itemStyle: { color: '#e67e22' }, barWidth: '55%' }],
  }), [stats.durationBuckets]);

  const altitudeOpt = useMemo<EChartsOption>(() => ({
    grid: { left: 40, right: 16, top: 16, bottom: 32 },
    xAxis: { type: 'category', data: stats.altitudeBuckets.map((b) => b.label), axisLabel: { color: '#94a3b8' }, splitLine: { show: false } },
    yAxis: { type: 'value', minInterval: 1, axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: '#1f2937' } } },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    series: [{ type: 'bar', data: stats.altitudeBuckets.map((b) => b.count), itemStyle: { color: '#9b59b6' }, barWidth: '55%' }],
  }), [stats.altitudeBuckets]);

  const definitionText = `Disconnected when ${fieldLabel} is ${DISCONNECT_COMPARISONS.find((c) => c.value === comparison)?.label ?? comparison} ${threshold}${fieldUnit ? ` ${fieldUnit}` : ''} — change this in the TopStrip controls; every number below updates with it.`;

  return (
    <div className="disconnect-dashboard">
      <p className="analysis-note">{definitionText}</p>

      <div className="disconnect-tiles">
        <StatTile label="Communication disconnections" value={stats.totalEvents.toLocaleString()} />
        <StatTile label="Hours without communication" value={stats.totalDisconnectedHours.toFixed(2)} />
        <StatTile label="Longest disconnection" value={formatDurationCompact(stats.longestDisconnectionSec)} />
      </div>

      {stats.totalEvents === 0 ? (
        <div className="analysis-note">No disconnections detected under the current definition.</div>
      ) : (
        <>
          <div className="relationship-panel">
            <div className="relationship-panel-title">Distribution by hour</div>
            <div className="relationship-panel-caption">
              {stats.hasAbsoluteTime
                ? 'Number of disconnections that started in each clock hour (from the file timestamps).'
                : 'Not available — these files have no calendar timestamp, only elapsed time.'}
            </div>
            {stats.hasAbsoluteTime && <StaticChart option={hourlyOpt} height={220} />}
          </div>

          <div className="relationship-panel">
            <div className="relationship-panel-title">Distribution by disconnection duration</div>
            <div className="relationship-panel-caption">
              How long each disconnection lasted: under 15 min, 15 min–1 hr, 1–2 hrs, or 2+ hrs.
            </div>
            <StaticChart option={durationOpt} height={220} />
          </div>

          <div className="relationship-panel">
            <div className="relationship-panel-title">Distribution by altitude</div>
            <div className="relationship-panel-caption">
              Altitude band at which the aircraft was flying when the disconnection occurred.
              {stats.altitudeKnownCount < stats.totalEvents
                ? ` (altitude unknown for ${stats.totalEvents - stats.altitudeKnownCount} of ${stats.totalEvents} events)`
                : ''}
            </div>
            {stats.altitudeKnownCount > 0 ? (
              <StaticChart option={altitudeOpt} height={220} />
            ) : (
              <div className="analysis-note">No altitude data available for the detected events.</div>
            )}
          </div>

          <div className="insights-grid">
            <div className="insight-card tone-neutral">
              <div className="insight-title">Disconnection rate</div>
              <div className="insight-value">{fmtRate(stats.disconnectionRatePerHour)} / hr</div>
              <div className="insight-detail">
                {stats.totalEvents} events across {stats.totalFlightHours.toFixed(1)} total flight hours.
              </div>
            </div>
            {stats.mostAffectedHour && (
              <div className="insight-card tone-neutral">
                <div className="insight-title">Most affected hour</div>
                <div className="insight-value">{String(stats.mostAffectedHour.hour).padStart(2, '0')}:00</div>
                <div className="insight-detail">{stats.mostAffectedHour.count} disconnections starting in this hour.</div>
              </div>
            )}
            {stats.typicalDurationBucket && (
              <div className="insight-card tone-neutral">
                <div className="insight-title">Typical disconnection length</div>
                <div className="insight-value">{stats.typicalDurationBucket.label}</div>
                <div className="insight-detail">
                  {stats.typicalDurationBucket.count} of {stats.totalEvents} events fell in this range.
                </div>
              </div>
            )}
            {stats.mostAffectedAltitudeBucket && (
              <div className="insight-card tone-neutral">
                <div className="insight-title">Most affected altitude band</div>
                <div className="insight-value">{stats.mostAffectedAltitudeBucket.label}</div>
                <div className="insight-detail">
                  {stats.mostAffectedAltitudeBucket.count} of {stats.altitudeKnownCount} events occurred at this altitude range.
                </div>
              </div>
            )}
            {stats.mostDisconnectionsAircraft && (
              <div className="insight-card tone-neutral">
                <div className="insight-title">Most disconnections (aircraft)</div>
                <div className="insight-value">{stats.mostDisconnectionsAircraft.label}</div>
                <div className="insight-detail">
                  {stats.mostDisconnectionsAircraft.count} events
                  {stats.fewestDisconnectionsAircraft
                    ? ` · fewest: ${stats.fewestDisconnectionsAircraft.label} (${stats.fewestDisconnectionsAircraft.count})`
                    : ''}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="disconnect-tile">
      <div className="disconnect-tile-label">{label}</div>
      <div className="disconnect-tile-value">{value}</div>
    </div>
  );
}

function fmtRate(v: number): string {
  return Number.isFinite(v) ? v.toFixed(2) : '—';
}

function formatDurationCompact(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0 min';
  if (sec < 3600) return `${(sec / 60).toFixed(1)} min`;
  return `${(sec / 3600).toFixed(1)} hr`;
}
