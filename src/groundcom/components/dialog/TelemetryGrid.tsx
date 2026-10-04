import type { LiveSample } from '../../features/simulation/useLiveSample';
import { rollColor, antennaElevationColor, COLORS } from '../../../lib/colors';
import { formatTimestamp } from '../../../lib/geo/time';
import { parseAntennaSelection, antennaSelectionLabel } from '../../lib/antenna';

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

/** Forked from the base app's TelemetryGrid.tsx against this module's own
 * schema — reuses the same generic color rules (rollColor,
 * antennaElevationColor) since both are plain angle-magnitude bands, not
 * satcom-specific. */
export function TelemetryGrid({ sample }: Props) {
  if (!sample) return <div className="telemetry-empty">No data at cursor.</div>;

  const rollC = rollColor(sample.roll);
  const gndElC = antennaElevationColor(sample.gndAntennaElevation);
  const adtElC = antennaElevationColor(sample.adtAntennaElevationCmd);

  const hasAltitude = Number.isFinite(sample.altitude);
  const hasPitch = Number.isFinite(sample.pitch);
  const hasRoll = Number.isFinite(sample.roll);
  const hasGndEl = Number.isFinite(sample.gndAntennaElevation);
  const hasGndAz = Number.isFinite(sample.gndAntennaAzimuth);
  const hasAdtEl = Number.isFinite(sample.adtAntennaElevationCmd);
  const hasAdtAz = Number.isFinite(sample.adtAntennaAzimuthInd);

  const extraEntries = Object.entries(sample.extras);

  return (
    <div>
      {!sample.inRange && (
        <div className="telemetry-oor">
          Cursor is outside this aircraft's time range.
        </div>
      )}

      <div className="telemetry-grid">
        <Row label="Timestamp" value={formatTimestamp(sample.t)} />
        <Row label="Latitude" value={`${fmt(sample.lat, 5)}°`} />
        <Row label="Longitude" value={`${fmt(sample.lon, 5)}°`} />
        {hasAltitude && <Row label="Altitude" value={`${fmt(sample.altitude, 0)} ft`} />}

        <Row label="Heading" value={`${fmt(sample.heading, 1)}°`} />
        {hasPitch && <Row label="Pitch" value={`${fmt(sample.pitch, 1)}°`} />}
        {hasRoll && (
          <Row label="Roll">
            <Badge color={rollC.hex}>{fmt(sample.roll, 1)}°</Badge>
          </Row>
        )}

        {sample.gndStationCmd && <Row label="Ground station" value={sample.gndStationCmd} />}
        {sample.antSelectInd && (
          <Row label="Selected antenna" value={antennaSelectionLabel(parseAntennaSelection(sample.antSelectInd))} />
        )}

        {hasGndEl && (
          <Row label="Ground antenna elevation">
            <Badge color={gndElC.hex}>{fmt(sample.gndAntennaElevation, 1)}°</Badge>
          </Row>
        )}
        {hasGndAz && <Row label="Ground antenna azimuth" value={`${fmt(sample.gndAntennaAzimuth, 1)}°`} />}
        {hasAdtEl && (
          <Row label="Aircraft antenna elevation">
            <Badge color={adtElC.hex}>{fmt(sample.adtAntennaElevationCmd, 1)}°</Badge>
          </Row>
        )}
        {hasAdtAz && <Row label="Aircraft antenna azimuth" value={`${fmt(sample.adtAntennaAzimuthInd, 1)}°`} />}

        <Row label="Elevation mismatch">
          <Badge color={COLORS.gray}>{fmt(sample.elevationDeltaDeg, 2)}°</Badge>
        </Row>
        <Row label="Azimuth mismatch">
          <Badge color={COLORS.gray}>{fmt(sample.azimuthDeltaDeg, 2)}°</Badge>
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
