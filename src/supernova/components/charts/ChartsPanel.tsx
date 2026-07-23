import type { SupernovaDataset } from '../../lib/types';
import { ParamChart } from './ParamChart';
import { ThroughputChart } from './ThroughputChart';
import { LatencyVsSignalChart } from './LatencyVsSignalChart';
import { ObstructionVsDownloadChart } from './ObstructionVsDownloadChart';
import { ObstructionVsSignalChart } from './ObstructionVsSignalChart';

type Props = { aircraft: SupernovaDataset };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="chart-section">
      <div className="chart-section-header">{title}</div>
      <div className="chart-section-body">{children}</div>
    </div>
  );
}

/** Per-entity time-series charts for Supernova's own telemetry fields. */
export function ChartsPanel({ aircraft }: Props) {
  return (
    <div className="charts-panel">
      <Section title="Link performance">
        <ParamChart aircraft={aircraft} field="downloadMbps" label="Download" unit="Mbps" color="#3498db" />
        <ParamChart aircraft={aircraft} field="uploadMbps" label="Upload" unit="Mbps" color="#2ecc71" />
        <ParamChart aircraft={aircraft} field="latencyMs" label="Latency" unit="ms" color="#e67e22" />
        <ParamChart aircraft={aircraft} field="pingDropRate" label="Ping drop rate" unit="%" color="#e74c3c" />
        <ParamChart aircraft={aircraft} field="signalQuality" label="Signal quality" unit="%" color="#ffd166" />
        <ThroughputChart aircraft={aircraft} />
      </Section>

      <Section title="Relationships">
        <LatencyVsSignalChart aircraft={aircraft} />
        <ObstructionVsSignalChart aircraft={aircraft} />
        <ObstructionVsDownloadChart aircraft={aircraft} />
      </Section>

      <Section title="Link health">
        <ParamChart aircraft={aircraft} field="uptimeSec" label="Uptime" unit="sec" color="#1abc9c" />
        <ParamChart aircraft={aircraft} field="obstructions" label="Obstructions" color="#9b59b6" />
        <ParamChart aircraft={aircraft} field="sigmaM" label="Sigma" unit="m" color="#95a5a6" />
      </Section>

      <Section title="Motion">
        <ParamChart aircraft={aircraft} field="altitude" label="Altitude" color="#2ecc71" />
        <ParamChart aircraft={aircraft} field="horizontalSpeedKmh" label="Horizontal speed" unit="km/h" color="#3498db" />
        <ParamChart aircraft={aircraft} field="verticalSpeedKmh" label="Vertical speed" unit="km/h" color="#f39c12" />
      </Section>

      <Section title="GPS">
        <ParamChart aircraft={aircraft} field="gpsSatellitesCount" label="GPS satellites" color="#16a085" />
      </Section>
    </div>
  );
}
