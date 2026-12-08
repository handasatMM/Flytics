import type { AircraftDataset } from '../../lib/types';
import { SingleParamChart } from './SingleParamChart';
import { bandsForAntennaElevation, bandsForEsNo } from '../../lib/colors';
import { columnForRole, roleLabel } from '../../lib/analysis/fields';
import { platformHasOwnNames, platformMainChartColumns } from '../../lib/satcomColumnNames';
import { useFlightSegment } from '../../features/simulation/flightSegments';
import { formatTimestamp } from '../../lib/geo/time';

type Props = { aircraft: AircraftDataset };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  // A section whose every graph is skipped (none of its columns in this file)
  // is not drawn at all.
  const shown = (Array.isArray(children) ? children : [children]).some(Boolean);
  if (!shown) return null;
  return (
    <div className="chart-section">
      <div className="chart-section-header">{title}</div>
      <div className="chart-section-body">{children}</div>
    </div>
  );
}

/**
 * Main time-series panel in the dialog. One chart per parameter, sectioned
 * for readability. The Charts tab used to split this across multiple tabs
 * (Signal / Geometry / Altitude); we consolidate into a single scrollable view
 * now that the dialog is wider and taller.
 */
export function ChartsPanel({ aircraft }: Props) {
  const elevBands = bandsForAntennaElevation();
  const esnoBands = bandsForEsNo();

  // A graph of a file column is titled with that column's own name in this
  // file (Terminal_Rx_EbNo, Roll_Angle, …), and skipped when the file has no
  // column for it. Derived graphs (satellite angle, turn rate, selected
  // altitude) are computed for every file and always shown.
  const col = (role: string) => columnForRole(aircraft, role);
  const P = (role: string, fallback: string, props: Omit<React.ComponentProps<typeof SingleParamChart>, 'aircraft' | 'field' | 'label'>) => {
    const name = aircraft.meta.mapping ? col(role) : roleLabel(role, fallback);
    if (!name) return null;
    return <SingleParamChart aircraft={aircraft} field={role} label={name} {...props} />;
  };

  // Several flights of one terminal in the file (platform2): which one the
  // graphs show — the one the timeline is in.
  const seg = useFlightSegment(aircraft);
  const t0 = aircraft.raw.timeSec[0];

  return (
    <div className="charts-panel">
      {seg && (
        <div className="charts-flight-note" dir="rtl">
          טיסה {seg.index + 1} מתוך {seg.segments.length} · 
          <span dir="ltr">
            {formatTimestamp(t0 + seg.segments[seg.index].startSec)} – {formatTimestamp(t0 + seg.segments[seg.index].endSec)}
          </span>
          <span className="charts-flight-hint"> · הגרפים מציגים את הטיסה שבה נמצא ציר הזמן</span>
        </div>
      )}
      <Section title="Signal quality">
        {P('uavEsNo', 'UAV Es/No', { unit: 'dB', color: '#3498db', thresholdBands: esnoBands })}
        {P('gdtEsNo', 'GDT Es/No', { unit: 'dB', color: '#2ecc71', thresholdBands: esnoBands })}
        {P('gdtRssi', 'GDT RSSI', { unit: 'dBm', color: '#e67e22' })}
      </Section>

      <Section title="Geometry">
        <SingleParamChart
          aircraft={aircraft} field="satAngleDeg" label="Satellite angle (roll-adjusted)" unit="deg"
          color="#ffd166" />
        {P('antRxElevation', 'Antenna RX elevation', { unit: 'deg', color: '#3498db', yDomain: [0, 90], thresholdBands: elevBands })}
        {P('antTxElevation', 'Antenna TX elevation', { unit: 'deg', color: '#9b59b6', yDomain: [0, 90], thresholdBands: elevBands })}
        {P('antMechAzimuth', 'Antenna mech azimuth', { unit: 'deg', color: '#1abc9c', yDomain: [0, 360] })}
        {/* platform2: antenna pointing columns kept as extras, drawn here (not in Extras). */}
        {platformMainChartColumns()
          .filter((c) => aircraft.raw.extras[c.column]?.kind === 'numeric')
          .map((c) => (
            <SingleParamChart key={c.column} aircraft={aircraft} field={c.column} label={c.column} unit={c.unit} color={c.color} />
          ))}
      </Section>

      <Section title="Attitude">
        {P('roll', 'Roll', { unit: 'deg', color: '#e74c3c' })}
        {P('pitch', 'Pitch', { unit: 'deg', color: '#1abc9c' })}
        {P('heading', 'Heading', { unit: 'deg', color: '#9b59b6', yDomain: [0, 360] })}
        <SingleParamChart
          aircraft={aircraft} field="headingRateDegPerSec" label="Turn rate" unit="°/s"
          color="#f39c12" />
      </Section>

      <Section title="Altitude">
        {P('gpsAlt', 'GPS altitude', { unit: 'ft', color: '#2ecc71' })}
        {P('baroAlt', 'Baro altitude', { unit: 'ft', color: '#e67e22' })}
        {/* On a platform with its own names (platform2), not drawn empty when
            the file has no altitude column to derive it from. */}
        {(!platformHasOwnNames() || !aircraft.meta.mapping || col('gpsAlt') || col('baroAlt')) && (
          <SingleParamChart
            aircraft={aircraft} field="selectedAltFt" label="Selected altitude (derived)" unit="ft"
            color="#3498db" />
        )}
      </Section>
    </div>
  );
}
