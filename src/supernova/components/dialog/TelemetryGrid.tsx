import type { LiveSample } from '../../features/simulation/useLiveSample';
import { formatTimestamp } from '../../../lib/geo/time';

type Props = { sample: LiveSample | null };

function fmt(n: number, dp = 2): string {
  if (!Number.isFinite(n)) return '—';
  return n.toFixed(dp);
}

export function TelemetryGrid({ sample }: Props) {
  if (!sample) return <div className="telemetry-empty">No data at cursor.</div>;

  const hasDownload = Number.isFinite(sample.downloadMbps);
  const hasUpload = Number.isFinite(sample.uploadMbps);
  const hasLatency = Number.isFinite(sample.latencyMs);
  const hasPingDrop = Number.isFinite(sample.pingDropRate);
  const hasSignal = Number.isFinite(sample.signalQuality);
  const hasUptime = Number.isFinite(sample.uptimeSec);
  const hasObstructions = Number.isFinite(sample.obstructions);
  const hasAltitude = Number.isFinite(sample.altitude);
  const hasHSpeed = Number.isFinite(sample.horizontalSpeedKmh);
  const hasVSpeed = Number.isFinite(sample.verticalSpeedKmh);
  const hasSats = Number.isFinite(sample.gpsSatellitesCount);
  const hasSigma = Number.isFinite(sample.sigmaM);

  const extraEntries = Object.entries(sample.extras);

  return (
    <div>
      {!sample.inRange && (
        <div className="telemetry-oor">
          Cursor is outside this entity's time range.
        </div>
      )}

      <div className="telemetry-grid">
        <Row label="Timestamp" value={formatTimestamp(sample.t)} />
        <Row label="Latitude" value={`${fmt(sample.lat, 5)}°`} />
        <Row label="Longitude" value={`${fmt(sample.lon, 5)}°`} />
        {sample.terminalId && <Row label="Terminal ID" value={sample.terminalId} />}
        {sample.tailNumber && <Row label="Tail number" value={sample.tailNumber} />}

        {hasDownload && <Row label="Download" value={`${fmt(sample.downloadMbps, 1)} Mbps`} />}
        {hasUpload && <Row label="Upload" value={`${fmt(sample.uploadMbps, 1)} Mbps`} />}
        {hasLatency && <Row label="Latency" value={`${fmt(sample.latencyMs, 0)} ms`} />}
        {hasPingDrop && <Row label="Ping drop rate" value={`${fmt(sample.pingDropRate, 1)}%`} />}
        {hasSignal && <Row label="Signal quality" value={`${fmt(sample.signalQuality, 0)}%`} />}
        {hasUptime && <Row label="Uptime" value={`${fmt(sample.uptimeSec, 0)} s`} />}
        {hasObstructions && <Row label="Obstructions" value={fmt(sample.obstructions, 0)} />}

        {hasAltitude && <Row label="Altitude" value={fmt(sample.altitude, 0)} />}
        {hasHSpeed && <Row label="Horizontal speed" value={`${fmt(sample.horizontalSpeedKmh, 1)} km/h`} />}
        {hasVSpeed && <Row label="Vertical speed" value={`${fmt(sample.verticalSpeedKmh, 1)} km/h`} />}
        {hasSats && <Row label="GPS satellites" value={fmt(sample.gpsSatellitesCount, 0)} />}
        {sample.gpsReady && <Row label="GPS ready" value={sample.gpsReady} />}
        {sample.gpsEnabled && <Row label="GPS enabled" value={sample.gpsEnabled} />}
        {hasSigma && <Row label="Sigma" value={`${fmt(sample.sigmaM, 1)} m`} />}

        {sample.softwareVersion && <Row label="Software version" value={sample.softwareVersion} />}
        {sample.ipv4 && <Row label="IPv4" value={sample.ipv4} />}
        {sample.warnings && <Row label="Warnings" value={sample.warnings} />}
        {sample.telemetryId && <Row label="Telemetry ID" value={sample.telemetryId} />}
        {sample.source && <Row label="Source" value={sample.source} />}
      </div>

      {extraEntries.length > 0 && (
        <>
          <div className="telemetry-section">Extra columns</div>
          <div className="telemetry-grid">
            {extraEntries.map(([col, ex]) => (
              <Row
                key={col}
                label={ex.label}
                value={ex.kind === 'numeric' ? fmt(ex.value, 3) : (ex.value || '—')}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value?: string }) {
  return (
    <div className="tg-row">
      <span className="tg-label">{label}</span>
      <span className="tg-value">{value ?? '—'}</span>
    </div>
  );
}
