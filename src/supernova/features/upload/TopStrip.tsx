import { useSupernovaStore } from '../aircraft/store';
import { ManagerButton } from '../../../access/ManagerButton';
import { UploadPanel } from './UploadPanel';
import { AircraftLegend } from '../aircraft/AircraftLegend';
import { SUPERNOVA_ANALYSIS_FIELDS } from '../../lib/analysis/fields';
import { DISCONNECT_COMPARISONS, type DisconnectComparison } from '../../../lib/analysis/disconnections';
import { DraftNumberInput } from '../../../lib/ui/DraftNumberInput';
import { useSupernovaAnalysisStore } from '../analysis/store';
import { useSupernovaMlStore } from '../analysis/useMlInsights';

type Props = {
  onBack?: () => void;
};

export function TopStrip({ onBack }: Props) {
  const disconnectFieldKey = useSupernovaStore((s) => s.disconnectFieldKey);
  const setDisconnectFieldKey = useSupernovaStore((s) => s.setDisconnectFieldKey);
  const disconnectComparison = useSupernovaStore((s) => s.disconnectComparison);
  const setDisconnectComparison = useSupernovaStore((s) => s.setDisconnectComparison);
  const disconnectThreshold = useSupernovaStore((s) => s.disconnectThreshold);
  const setDisconnectThreshold = useSupernovaStore((s) => s.setDisconnectThreshold);
  const showDisconnections = useSupernovaStore((s) => s.showDisconnections);
  const showUnexplainedDrops = useSupernovaStore((s) => s.showUnexplainedDrops);
  const setShowUnexplainedDrops = useSupernovaStore((s) => s.setShowUnexplainedDrops);
  const unexplainedCount = useSupernovaMlStore((s) => s.events.length);
  const mlStatus = useSupernovaMlStore((s) => s.state.status);
  const setShowDisconnections = useSupernovaStore((s) => s.setShowDisconnections);
  const showObstructionClusters = useSupernovaStore((s) => s.showObstructionClusters);
  const setShowObstructionClusters = useSupernovaStore((s) => s.setShowObstructionClusters);
  const obstructionClusterEpsMeters = useSupernovaStore((s) => s.obstructionClusterEpsMeters);
  const setObstructionClusterEpsMeters = useSupernovaStore((s) => s.setObstructionClusterEpsMeters);
  const obstructionClusterMinSamples = useSupernovaStore((s) => s.obstructionClusterMinSamples);
  const setObstructionClusterMinSamples = useSupernovaStore((s) => s.setObstructionClusterMinSamples);
  const showBadLinkAreas = useSupernovaStore((s) => s.showBadLinkAreas);
  const setShowBadLinkAreas = useSupernovaStore((s) => s.setShowBadLinkAreas);
  const badLinkAreaRadiusKm = useSupernovaStore((s) => s.badLinkAreaRadiusKm);
  const setBadLinkAreaRadiusKm = useSupernovaStore((s) => s.setBadLinkAreaRadiusKm);
  const aircraftCount = useSupernovaStore((s) => s.order.length);
  const openAnalysis = useSupernovaAnalysisStore((s) => s.setOpen);

  return (
    <div className="top-strip">
      {onBack && (
        <button type="button" className="back-btn" onClick={onBack} title="Return to the app selection screen">
          ← Back
        </button>
      )}

      <div className="brand">
        <img src="/top-logo.jpg" alt="" className="brand-logo-img" width={60} height={60} />
        <span className="brand-name">Flytics</span>
        <span className="brand-mode">סופרנובה</span>
      </div>

      <UploadPanel />

      <div
        className="config-group"
        title="Define a disconnection: the parameter and threshold apply to every loaded entity at once."
      >
        <label>Disconnect if</label>
        <select
          className="disconnect-field-select"
          value={disconnectFieldKey}
          onChange={(e) => setDisconnectFieldKey(e.target.value)}
        >
          {SUPERNOVA_ANALYSIS_FIELDS.map((f) => (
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
        title="Amber rings: drops the model can't explain from altitude, speed and climb, course and GNSS quality. Details in Analysis → Disconnections."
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

      <div
        className="config-group"
        title="Clusters recurring obstruction events across every visible entity into map hotspots (backend/ml, DBSCAN). Reflects only what's currently loaded, not the fleet's full history."
      >
        <label className="disconnect-toggle">
          <input
            type="checkbox"
            checked={showObstructionClusters}
            onChange={(e) => setShowObstructionClusters(e.target.checked)}
          />
          <span>Obstruction clusters (beta)</span>
        </label>
        {showObstructionClusters && (
          <>
            <label>eps (m)</label>
            <DraftNumberInput
              min={1}
              className="disconnect-threshold"
              value={obstructionClusterEpsMeters}
              onChange={setObstructionClusterEpsMeters}
            />
            <label>min pts</label>
            <DraftNumberInput
              integer
              min={1}
              className="disconnect-threshold"
              value={obstructionClusterMinSamples}
              onChange={setObstructionClusterMinSamples}
            />
          </>
        )}
      </div>

      <div
        className="config-group"
        title="Flags points with low signal quality (<40%) or a GPS-not-ready flag, deduplicated by distance — a fixed-rule complement to the DBSCAN obstruction clusters above."
      >
        <label className="disconnect-toggle">
          <input
            type="checkbox"
            checked={showBadLinkAreas}
            onChange={(e) => setShowBadLinkAreas(e.target.checked)}
          />
          <span>Bad link / GPS areas</span>
        </label>
        {showBadLinkAreas && (
          <>
            <label>radius (km)</label>
            <DraftNumberInput
              min={0.05}
              className="disconnect-threshold"
              value={badLinkAreaRadiusKm}
              onChange={setBadLinkAreaRadiusKm}
            />
          </>
        )}
      </div>

      <button
        className="analysis-btn"
        disabled={aircraftCount === 0}
        onClick={() => openAnalysis(true)}
        title={aircraftCount === 0 ? 'Load at least one file to analyze' : 'Open statistical analysis across all loaded entities'}
      >
        <span className="analysis-btn-icon">📊</span>
        <span>Analysis</span>
      </button>

      <div className="spacer" />

      <ManagerButton module="supernova" />

      <AircraftLegend />

      <img src="/second-option.jpg" alt="" className="top-right-logo" />
    </div>
  );
}
