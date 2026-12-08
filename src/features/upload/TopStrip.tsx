import { useAircraftStore } from '../aircraft/store';
import { ManagerButton } from '../../access/ManagerButton';
import { useAnalysisStore } from '../analysis/store';
import { useSatcomMlStore } from '../analysis/useMlInsights';
import { UploadPanel } from './UploadPanel';
import { AircraftLegend } from '../aircraft/AircraftLegend';
import { ANALYSIS_FIELDS, fieldShown } from '../../lib/analysis/fields';
import { DISCONNECT_COMPARISONS, type DisconnectComparison } from '../../lib/analysis/disconnections';
import { DraftNumberInput } from '../../lib/ui/DraftNumberInput';
import type { SatcomPlatform } from '../../lib/satcomPlatforms';

type Props = {
  onBack?: () => void;
  platform: SatcomPlatform;
  initialFiles: File[];
};

export function TopStrip({ onBack, platform, initialFiles }: Props) {
  const aircraftCount = useAircraftStore((s) => s.order.length);
  const openAnalysis = useAnalysisStore((s) => s.setOpen);

  const disconnectFieldKey = useAircraftStore((s) => s.disconnectFieldKey);
  const setDisconnectFieldKey = useAircraftStore((s) => s.setDisconnectFieldKey);
  const disconnectComparison = useAircraftStore((s) => s.disconnectComparison);
  const setDisconnectComparison = useAircraftStore((s) => s.setDisconnectComparison);
  const disconnectThreshold = useAircraftStore((s) => s.disconnectThreshold);
  const setDisconnectThreshold = useAircraftStore((s) => s.setDisconnectThreshold);
  const showDisconnections = useAircraftStore((s) => s.showDisconnections);
  const showUnexplainedDrops = useAircraftStore((s) => s.showUnexplainedDrops);
  const setShowUnexplainedDrops = useAircraftStore((s) => s.setShowUnexplainedDrops);
  const unexplainedCount = useSatcomMlStore((s) => s.events.length);
  const mlStatus = useSatcomMlStore((s) => s.state.status);
  const setShowDisconnections = useAircraftStore((s) => s.setShowDisconnections);

  return (
    <div className="top-strip">
      {onBack && (
        <button type="button" className="back-btn" onClick={onBack} title="Return to the platform selection screen">
          ← Back
        </button>
      )}

      <div className="brand">
        <img src="/top-logo.jpg" alt="" className="brand-logo-img" width={60} height={60} />
        <span className="brand-name">Flytics</span>
      </div>

      <span className="config-group satcom-platform-chip" title="Selected platform">{platform.name}</span>

      <UploadPanel platform={platform} initialFiles={initialFiles} />

      <div
        className="config-group"
        title="Define a sat-com disconnection: the parameter and threshold apply to every loaded flight at once."
      >
        <label>Disconnect if</label>
        <select
          className="disconnect-field-select"
          value={disconnectFieldKey}
          onChange={(e) => setDisconnectFieldKey(e.target.value)}
        >
          {ANALYSIS_FIELDS.filter((f) => fieldShown(f) || f.key === disconnectFieldKey).map((f) => (
            <option key={f.key} value={f.key}>{f.label}</option>
          ))}
        </select>
        <select
          className="disconnect-comparison-select"
          value={disconnectComparison}
          onChange={(e) => setDisconnectComparison(e.target.value as DisconnectComparison)}
        >
          {DISCONNECT_COMPARISONS.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>
        <DraftNumberInput
          className="disconnect-threshold"
          value={disconnectThreshold}
          onChange={setDisconnectThreshold}
        />
      </div>

      <label className="config-group disconnect-toggle" title="Show or hide the red disconnection dots on the map">
        <input
          type="checkbox"
          checked={showDisconnections}
          onChange={(e) => setShowDisconnections(e.target.checked)}
        />
        <span>Show disconnections</span>
      </label>

      <label
        className="config-group disconnect-toggle unexplained-toggle"
        title="Amber rings: drops the model can't explain from attitude, geometry, altitude and antenna pointing. Details in Analysis → Disconnections."
      >
        <input
          type="checkbox"
          checked={showUnexplainedDrops}
          onChange={(e) => setShowUnexplainedDrops(e.target.checked)}
        />
        <span>
          Unexplained drops
          {mlStatus === 'loading' ? ' …' : mlStatus === 'ready' ? ` (${unexplainedCount})` : ''}
        </span>
      </label>

      <button
        className="analysis-btn"
        disabled={aircraftCount === 0}
        onClick={() => openAnalysis(true)}
        title={aircraftCount === 0 ? 'Load at least one file to analyze' : 'Open statistical analysis across all loaded files'}
      >
        <span className="analysis-btn-icon">📊</span>
        <span>Analysis</span>
      </button>

      <div className="spacer" />

      <ManagerButton module="satcom" />

      <AircraftLegend />

      <img src="/second-option.jpg" alt="" className="top-right-logo" />
    </div>
  );
}
