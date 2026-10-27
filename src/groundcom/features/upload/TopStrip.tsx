import { useGroundComStore } from '../aircraft/store';
import { ManagerButton } from '../../../access/ManagerButton';
import { useGroundComAnalysisStore } from '../analysis/store';
import { UploadPanel } from './UploadPanel';
import { AircraftLegend } from '../aircraft/AircraftLegend';
import { ANALYSIS_FIELDS } from '../../lib/analysis/fields';
import { DISCONNECT_COMPARISONS, type DisconnectComparison } from '../../../lib/analysis/disconnections';
import { DraftNumberInput } from '../../../lib/ui/DraftNumberInput';

type Props = {
  onBack?: () => void;
};

/** Forked from the base app's TopStrip.tsx against this module's own store
 * and field catalog. The "Analysis" button opens the full-screen stats panel
 * (correlations, relationship explorer, fleet summary, disconnections) —
 * everything there is client-side; there's no ML-insights backend call
 * (no /mlapi/groundcom/* route exists), so that one optional card from the
 * base app's panel is the only piece not ported. */
export function TopStrip({ onBack }: Props) {
  const aircraftCount = useGroundComStore((s) => s.order.length);
  const openAnalysis = useGroundComAnalysisStore((s) => s.setOpen);

  const disconnectFieldKey = useGroundComStore((s) => s.disconnectFieldKey);
  const setDisconnectFieldKey = useGroundComStore((s) => s.setDisconnectFieldKey);
  const disconnectComparison = useGroundComStore((s) => s.disconnectComparison);
  const setDisconnectComparison = useGroundComStore((s) => s.setDisconnectComparison);
  const disconnectThreshold = useGroundComStore((s) => s.disconnectThreshold);
  const setDisconnectThreshold = useGroundComStore((s) => s.setDisconnectThreshold);
  const showDisconnections = useGroundComStore((s) => s.showDisconnections);
  const setShowDisconnections = useGroundComStore((s) => s.setShowDisconnections);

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
      </div>

      <UploadPanel />

      <div
        className="config-group"
        title="Define a ground-link disconnection: the parameter and threshold apply to every loaded flight at once."
      >
        <label>Disconnect if</label>
        <select
          className="disconnect-field-select"
          value={disconnectFieldKey}
          onChange={(e) => setDisconnectFieldKey(e.target.value)}
        >
          {ANALYSIS_FIELDS.map((f) => (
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

      <ManagerButton module="groundcom" />

      <AircraftLegend />

      <img src="/second-option.jpg" alt="" className="top-right-logo" />
    </div>
  );
}
