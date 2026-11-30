import type { LiveSample } from '../../features/simulation/useLiveSample';
import { antennaElevationColor, esNoColor, rollColor, COLORS } from '../../lib/colors';
import { formatTimestamp } from '../../lib/geo/time';
import { MAX_INTERP_GAP_SEC } from '../../features/simulation/dataGaps';

type Props = { sample: LiveSample | null };

function fmt(n: number, dp = 2): string {
  if (!Number.isFinite(n)) return '—';
  return n.toFixed(dp);
}

function Badge({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span className="badge" style={{ background: color, color: readableText(color) }}>
      {children}
    </span>
  );
}

function readableText(bg: string): string {
  const hex = bg.replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? '#111' : '#fff';
}

export function TelemetryGrid({ sample }: Props) {
  if (!sample) return <div className="telemetry-empty">No data at cursor.</div>;

  const rollC = rollColor(sample.roll);
  const rxC = antennaElevationColor(sample.antRxElevation);
  const txC = antennaElevationColor(sample.antTxElevation);
  const uavC = esNoColor(sample.uavEsNo);
  const gdtC = esNoColor(sample.gdtEsNo);

  // Hide rows whose role wasn't mapped at import time — those show as all-NaN
  // and would clutter the grid.
  const hasRoll = Number.isFinite(sample.roll);
  const hasPitch = Number.isFinite(sample.pitch);
  const hasRx = Number.isFinite(sample.antRxElevation);
  const hasTx = Number.isFinite(sample.antTxElevation);
  const hasUav = Number.isFinite(sample.uavEsNo);
  const hasGdt = Number.isFinite(sample.gdtEsNo);
  const hasRssi = Number.isFinite(sample.gdtRssi);
  const hasAzimuth = Number.isFinite(sample.antMechAzimuth);
  const hasGps = Number.isFinite(sample.gpsAlt);
  const hasBaro = Number.isFinite(sample.baroAlt);

  const extraEntries = Object.entries(sample.extras);

  return (
    <div>
      {!sample.inRange && (
        <div className="telemetry-oor">
          Cursor is outside this aircraft's time range.
        </div>
      )}

      <div className="telemetry-grid">
        {sample.t - sample.rowT > MAX_INTERP_GAP_SEC ? (
          // Inside a gap in the data: what is shown is the last row recorded,
          // so it carries that row's own time, not the playback clock.
          <Row label="Timestamp">
            {formatTimestamp(sample.rowT)}
            <span className="tg-stale"> · אין נתונים מאז</span>
          </Row>
        ) : (
          <Row label="Timestamp" value={formatTimestamp(sample.t)} />
        )}
        <Row label="Latitude" value={`${fmt(sample.lat, 5)}°`} />
        <Row label="Longitude" value={`${fmt(sample.lon, 5)}°`} />
        {hasGps && <Row label="GPS altitude" value={`${fmt(sample.gpsAlt, 0)} ft`} />}
        {hasBaro && <Row label="Baro altitude" value={`${fmt(sample.baroAlt, 0)} ft`} />}
        <Row label="Selected altitude" value={`${fmt(sample.selectedAltFt, 0)} ft`} />

        <Row label="Heading" value={`${fmt(sample.heading, 1)}°`} />
        {hasPitch && <Row label="Pitch" value={`${fmt(sample.pitch, 1)}°`} />}
        {hasRoll && (
          <Row label="Roll">
            <Badge color={rollC.hex}>{fmt(sample.roll, 1)}°</Badge>
          </Row>
        )}

        {hasAzimuth && <Row label="Antenna Az (mech)" value={`${fmt(sample.antMechAzimuth, 1)}°`} />}
        {hasRx && (
          <Row label="Antenna RX elev">
            <Badge color={rxC.hex}>{fmt(sample.antRxElevation, 1)}°</Badge>
          </Row>
        )}
        {hasTx && (
          <Row label="Antenna TX elev">
            <Badge color={txC.hex}>{fmt(sample.antTxElevation, 1)}°</Badge>
          </Row>
        )}

        {hasUav && (
          <Row label="UAV Es/No">
            <Badge color={uavC.hex}>{fmt(sample.uavEsNo, 2)} dB</Badge>
          </Row>
        )}
        {hasGdt && (
          <Row label="GDT Es/No">
            <Badge color={gdtC.hex}>{fmt(sample.gdtEsNo, 2)} dB</Badge>
          </Row>
        )}
        {hasRssi && <Row label="GDT RSSI" value={`${fmt(sample.gdtRssi, 1)} dBm`} />}

        {sample.inboundDataRate && <Row label="Inbound rate" value={sample.inboundDataRate} />}

        <Row label="Sat angle (roll-adj)">
          <Badge color={COLORS.gray}>{fmt(sample.satAngleDeg, 2)}°</Badge>
        </Row>
        <Row label="Turn rate" value={`${fmt(sample.headingRateDegPerSec, 2)}°/s`} />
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

function Row({ label, value, children }: { label: string; value?: string; children?: React.ReactNode }) {
  return (
    <div className="tg-row">
      <span className="tg-label">{label}</span>
      <span className="tg-value">{children ?? value ?? '—'}</span>
    </div>
  );
}
