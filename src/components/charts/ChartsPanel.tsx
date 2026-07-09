import type { AircraftDataset } from '../../lib/types';
import { SingleParamChart } from './SingleParamChart';
import { bandsForAntennaElevation, bandsForEsNo } from '../../lib/colors';

type Props = { aircraft: AircraftDataset };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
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

  return (
    <div className="charts-panel">
      <Section title="Signal quality">
        <SingleParamChart
          aircraft={aircraft} field="uavEsNo" label="UAV Es/No" unit="dB"
          color="#3498db" thresholdBands={esnoBands} />
        <SingleParamChart
          aircraft={aircraft} field="gdtEsNo" label="GDT Es/No" unit="dB"
          color="#2ecc71" thresholdBands={esnoBands} />
        <SingleParamChart
          aircraft={aircraft} field="gdtRssi" label="GDT RSSI" unit="dBm"
          color="#e67e22" />
      </Section>

      <Section title="Geometry">
        <SingleParamChart
          aircraft={aircraft} field="satAngleDeg" label="Satellite angle (roll-adjusted)" unit="deg"
          color="#ffd166" />
        <SingleParamChart
          aircraft={aircraft} field="antRxElevation" label="Antenna RX elevation" unit="deg"
          color="#3498db" yDomain={[0, 90]} thresholdBands={elevBands} />
        <SingleParamChart
          aircraft={aircraft} field="antTxElevation" label="Antenna TX elevation" unit="deg"
          color="#9b59b6" yDomain={[0, 90]} thresholdBands={elevBands} />
        <SingleParamChart
          aircraft={aircraft} field="antMechAzimuth" label="Antenna mech azimuth" unit="deg"
          color="#1abc9c" yDomain={[0, 360]} />
      </Section>

      <Section title="Attitude">
        <SingleParamChart
          aircraft={aircraft} field="roll" label="Roll" unit="deg"
          color="#e74c3c" />
        <SingleParamChart
          aircraft={aircraft} field="pitch" label="Pitch" unit="deg"
          color="#1abc9c" />
        <SingleParamChart
          aircraft={aircraft} field="heading" label="Heading" unit="deg"
          color="#9b59b6" yDomain={[0, 360]} />
        <SingleParamChart
          aircraft={aircraft} field="headingRateDegPerSec" label="Turn rate" unit="°/s"
          color="#f39c12" />
      </Section>

      <Section title="Altitude">
        <SingleParamChart
          aircraft={aircraft} field="gpsAlt" label="GPS altitude" unit="ft"
          color="#2ecc71" />
        <SingleParamChart
          aircraft={aircraft} field="baroAlt" label="Baro altitude" unit="ft"
          color="#e67e22" />
        <SingleParamChart
          aircraft={aircraft} field="selectedAltFt" label="Selected altitude (derived)" unit="ft"
          color="#3498db" />
      </Section>
    </div>
  );
}
