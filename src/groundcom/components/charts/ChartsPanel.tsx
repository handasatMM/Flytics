import type { GroundComDataset } from '../../lib/types';
import { SingleParamChart } from './SingleParamChart';
import { bandsForAntennaElevation } from '../../../lib/colors';

type Props = { aircraft: GroundComDataset };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="chart-section">
      <div className="chart-section-header">{title}</div>
      <div className="chart-section-body">{children}</div>
    </div>
  );
}

/** Forked from the base app's ChartsPanel.tsx against this module's own
 * schema — sectioned into antenna angles, attitude, and altitude instead of
 * signal/geometry/altitude (no dB signal metric exists here). */
export function ChartsPanel({ aircraft }: Props) {
  const elevBands = bandsForAntennaElevation();

  return (
    <div className="charts-panel">
      <Section title="Antenna angles">
        <SingleParamChart
          aircraft={aircraft} field="gndAntennaElevation" label="Ground antenna elevation" unit="deg"
          color="#22d3ee" yDomain={[0, 90]} thresholdBands={elevBands} />
        <SingleParamChart
          aircraft={aircraft} field="adtAntennaElevationCmd" label="Aircraft antenna elevation" unit="deg"
          color="#f59e0b" yDomain={[0, 90]} thresholdBands={elevBands} />
        <SingleParamChart
          aircraft={aircraft} field="gndAntennaAzimuth" label="Ground antenna azimuth" unit="deg"
          color="#22d3ee" yDomain={[0, 360]} />
        <SingleParamChart
          aircraft={aircraft} field="adtAntennaAzimuthInd" label="Aircraft antenna azimuth" unit="deg"
          color="#f59e0b" yDomain={[0, 360]} />
        <SingleParamChart
          aircraft={aircraft} field="elevationDeltaDeg" label="Elevation mismatch" unit="deg"
          color="#e74c3c" />
        <SingleParamChart
          aircraft={aircraft} field="azimuthDeltaDeg" label="Azimuth mismatch" unit="deg"
          color="#e74c3c" />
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
          aircraft={aircraft} field="altitude" label="Altitude" unit="ft"
          color="#3498db" />
      </Section>
    </div>
  );
}
