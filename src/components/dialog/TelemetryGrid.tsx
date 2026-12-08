import type { LiveSample } from '../../features/simulation/useLiveSample';
import { antennaElevationColor, esNoColor, rollColor, COLORS } from '../../lib/colors';
import { formatTimestamp } from '../../lib/geo/time';
import { MAX_INTERP_GAP_SEC } from '../../features/simulation/dataGaps';
import { roleLabel } from '../../lib/analysis/fields';
import { platformHasOwnNames } from '../../lib/satcomColumnNames';

type Props = {
  sample: LiveSample | null;
  /** role id -> this file's own column name: rows of file columns are
   * labelled with it. Absent, the built-in names are used. */
  columnNames?: Record<string, string>;
};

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

export function TelemetryGrid({ sample, columnNames }: Props) {
  if (!sample) return <div className="telemetry-empty">No data at cursor.</div>;
  const name = (role: string, fallback: string) => columnNames?.[role] ?? roleLabel(role, fallback);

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

  // Inside a gap in the data (more than 3 minutes since the last record):
  // the aircraft is not flying, and no readings are shown.
  if (sample.inRange && sample.t - sample.rowT > MAX_INTERP_GAP_SEC) {
    return <div className="telemetry-not-flying" dir="rtl">לא בטיסה</div>;
  }

  return (
    <div>
      {!sample.inRange && (
        <div className="telemetry-oor">
          Cursor is outside this aircraft's time range.
        </div>
      )}

      <div className="telemetry-grid">
        <Row label="Timestamp" value={formatTimestamp(sample.t)} />
        <Row label={name('lat', 'Latitude')} value={`${fmt(sample.lat, 5)}°`} />
        <Row label={name('lon', 'Longitude')} value={`${fmt(sample.lon, 5)}°`} />
        {hasGps && <Row label={name('gpsAlt', 'GPS altitude')} value={`${fmt(sample.gpsAlt, 0)} ft`} />}
        {hasBaro && <Row label={name('baroAlt', 'Baro altitude')} value={`${fmt(sample.baroAlt, 0)} ft`} />}
        {/* On platform2 (own names) only when there is an altitude to derive it from. */}
        {(!platformHasOwnNames() || hasGps || hasBaro) && (
          <Row label="Selected altitude" value={`${fmt(sample.selectedAltFt, 0)} ft`} />
        )}

        <Row label={name('heading', 'Heading')} value={`${fmt(sample.heading, 1)}°`} />
        {hasPitch && <Row label={name('pitch', 'Pitch')} value={`${fmt(sample.pitch, 1)}°`} />}
        {hasRoll && (
          <Row label={name('roll', 'Roll')}>
            <Badge color={rollC.hex}>{fmt(sample.roll, 1)}°</Badge>
          </Row>
        )}

        {hasAzimuth && <Row label={name('antMechAzimuth', 'Antenna Az (mech)')} value={`${fmt(sample.antMechAzimuth, 1)}°`} />}
        {hasRx && (
          <Row label={name('antRxElevation', 'Antenna RX elev')}>
            <Badge color={rxC.hex}>{fmt(sample.antRxElevation, 1)}°</Badge>
          </Row>
        )}
        {hasTx && (
          <Row label={name('antTxElevation', 'Antenna TX elev')}>
            <Badge color={txC.hex}>{fmt(sample.antTxElevation, 1)}°</Badge>
          </Row>
        )}

        {hasUav && (
          <Row label={name('uavEsNo', 'UAV Es/No')}>
            <Badge color={uavC.hex}>{fmt(sample.uavEsNo, 2)} dB</Badge>
          </Row>
        )}
        {hasGdt && (
          <Row label={name('gdtEsNo', 'GDT Es/No')}>
            <Badge color={gdtC.hex}>{fmt(sample.gdtEsNo, 2)} dB</Badge>
          </Row>
        )}
        {hasRssi && <Row label={name('gdtRssi', 'GDT RSSI')} value={`${fmt(sample.gdtRssi, 1)} dBm`} />}

        {sample.inboundDataRate && <Row label={name('inboundDataRate', 'Inbound rate')} value={sample.inboundDataRate} />}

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
