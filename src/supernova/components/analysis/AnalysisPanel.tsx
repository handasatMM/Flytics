import { useMemo, useState } from 'react';
import type { SupernovaDataset } from '../../lib/types';
import { useSupernovaStore } from '../../features/aircraft/store';
import { useSupernovaAnalysisStore, DEFAULT_CORRELATION_MATRIX_KEYS } from '../../features/analysis/store';
import { CorrelationMatrixChart } from '../../../components/analysis/CorrelationMatrixChart';
import { RelationshipExplorerChart } from '../../../components/analysis/RelationshipExplorerChart';
import { FleetSummaryTable, type FleetTableColDef } from '../../../components/analysis/FleetSummaryTable';
import { DisconnectionsDashboard } from '../../../components/analysis/DisconnectionsDashboard';
import { InsightsCards } from './InsightsCards';
import { MlInsightsCards } from './MlInsightsCards';
import { RegressionChart } from './RegressionChart';
import { SignalQualityBinsChart } from './SignalQualityBinsChart';
import { allSeriesDefs } from '../../lib/analysis/series';
import { supernovaFieldByKey } from '../../lib/analysis/fields';

const FLEET_TABLE_COLS: FleetTableColDef<SupernovaDataset>[] = [
  { key: 'downloadMbps', label: 'Download', unit: 'Mbps', ref: 'plain', get: (a) => a.raw.downloadMbps },
  { key: 'uploadMbps', label: 'Upload', unit: 'Mbps', ref: 'plain', get: (a) => a.raw.uploadMbps },
  { key: 'latencyMs', label: 'Latency', unit: 'ms', ref: 'plain', get: (a) => a.raw.latencyMs },
  { key: 'pingDropRate', label: 'Ping drop', unit: '%', ref: 'plain', get: (a) => a.raw.pingDropRate },
  { key: 'signalQuality', label: 'Signal quality', unit: '%', ref: 'plain', get: (a) => a.raw.signalQuality },
];

/**
 * Full-screen cross-entity analysis modal for Supernova — reuses the same
 * relationship-explorer / correlation-matrix / fleet-table machinery as the
 * satellite-comms app's analysis dialog, wired to Supernova's own terminal
 * telemetry field registry.
 */
export function AnalysisPanel() {
  const open = useSupernovaAnalysisStore((s) => s.open);
  const setOpen = useSupernovaAnalysisStore((s) => s.setOpen);
  const signal = useSupernovaAnalysisStore((s) => s.signal);
  const setSignal = useSupernovaAnalysisStore((s) => s.setSignal);
  const relationshipX = useSupernovaAnalysisStore((s) => s.relationshipX);
  const relationshipY = useSupernovaAnalysisStore((s) => s.relationshipY);
  const setRelationshipX = useSupernovaAnalysisStore((s) => s.setRelationshipX);
  const setRelationshipY = useSupernovaAnalysisStore((s) => s.setRelationshipY);
  const relationshipBinCount = useSupernovaAnalysisStore((s) => s.relationshipBinCount);
  const setRelationshipBinCount = useSupernovaAnalysisStore((s) => s.setRelationshipBinCount);
  const correlationMatrixKeys = useSupernovaAnalysisStore((s) => s.correlationMatrixKeys);
  const setCorrelationMatrixKeys = useSupernovaAnalysisStore((s) => s.setCorrelationMatrixKeys);
  const toggleCorrelationMatrixKey = useSupernovaAnalysisStore((s) => s.toggleCorrelationMatrixKey);

  const aircraft = useSupernovaStore((s) => s.aircraft);
  const order = useSupernovaStore((s) => s.order);
  const visible = useSupernovaStore((s) => s.visible);
  const disconnectFieldKey = useSupernovaStore((s) => s.disconnectFieldKey);
  const disconnectComparison = useSupernovaStore((s) => s.disconnectComparison);
  const disconnectThreshold = useSupernovaStore((s) => s.disconnectThreshold);

  const aircraftList = useMemo(
    () => order.map((id) => aircraft[id]).filter((a) => !!a && visible[a.id] !== false),
    [order, aircraft, visible],
  );

  const seriesDefs = useMemo(() => allSeriesDefs(aircraftList), [aircraftList]);
  const disconnectField = supernovaFieldByKey(disconnectFieldKey);
  const altitudeField = supernovaFieldByKey('altitude')!;

  const [tab, setTab] = useState<'overview' | 'disconnections'>('overview');

  if (!open) return null;

  return (
    <div className="analysis-overlay" role="dialog" aria-modal="true" aria-label="Statistical analysis">
      <div className="analysis-modal">
        <div className="analysis-header">
          <div className="analysis-title">
            <span className="analysis-icon">📊</span>
            Statistical Analysis
            <span className="analysis-subtitle">
              {aircraftList.length} of {order.length} entities · cross-file correlations & relationship explorer
            </span>
          </div>
          <div className="analysis-controls">
            <label className="analysis-control">
              <span>Signal</span>
              <select value={signal} onChange={(e) => setSignal(e.target.value as typeof signal)}>
                <option value="signalQuality">Signal quality</option>
                <option value="downloadMbps">Download</option>
                <option value="latencyMs">Latency</option>
              </select>
            </label>
            <button className="sd-btn sd-btn-ghost" onClick={() => setOpen(false)} title="Close (Esc)">Close</button>
          </div>
        </div>

        <div className="dialog-tabs">
          <button className={`tab-btn ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>Overview</button>
          <button className={`tab-btn ${tab === 'disconnections' ? 'active' : ''}`} onClick={() => setTab('disconnections')}>Disconnections</button>
        </div>

        <div className="analysis-body">
          {aircraftList.length === 0 ? (
            <div className="analysis-empty">
              <div style={{ fontSize: 36, marginBottom: 12 }}>📈</div>
              <div>No entities loaded.</div>
              <div className="analysis-empty-sub">Upload one or more terminal telemetry files to see statistical analysis.</div>
            </div>
          ) : tab === 'disconnections' ? (
            <DisconnectionsDashboard
              aircraftList={aircraftList}
              valueGetter={disconnectField?.get ?? (() => new Float64Array(0))}
              altitudeGetter={altitudeField.get}
              comparison={disconnectComparison}
              threshold={disconnectThreshold}
              fieldLabel={disconnectField?.label ?? disconnectFieldKey}
              fieldUnit={disconnectField?.unit ?? ''}
            />
          ) : (
            <>
              <InsightsCards aircraftList={aircraftList} />
              <MlInsightsCards aircraftList={aircraftList} />

              <Section title="Fleet summary">
                <FleetSummaryTable
                  aircraftList={aircraftList}
                  cols={FLEET_TABLE_COLS}
                  meta={(a) => ({ id: a.id, label: a.label, color: a.color, durationSec: a.meta.durationSec, rowCount: a.meta.rowCount })}
                />
              </Section>

              <Section title="Signal quality vs altitude">
                <p className="analysis-note">
                  Mean {signal === 'latencyMs' ? 'latency' : signal === 'downloadMbps' ? 'download' : 'signal quality'}{' '}
                  per altitude bin, with the best-performing band highlighted.
                </p>
                <SignalQualityBinsChart aircraftList={aircraftList} />
              </Section>

              <Section title="Regression">
                <p className="analysis-note">
                  OLS fit between any two mapped/extra columns — slope, intercept, and r² pooled across
                  visible entities.
                </p>
                <RegressionChart aircraftList={aircraftList} />
              </Section>

              <Section title="Correlation matrix">
                <p className="analysis-note">
                  Pearson r pooled across visible entities. Choose mapped telemetry columns and any
                  numeric extras below.
                </p>
                <CorrelationMatrixChart
                  aircraftList={aircraftList}
                  seriesDefs={seriesDefs}
                  selectedKeys={correlationMatrixKeys}
                  onToggleKey={toggleCorrelationMatrixKey}
                  onSetKeys={setCorrelationMatrixKeys}
                  defaultKeys={DEFAULT_CORRELATION_MATRIX_KEYS}
                  coreKeys={seriesDefs.filter((d) => !d.key.startsWith('extra:')).map((d) => d.key)}
                />
              </Section>

              <Section title="Relationship explorer">
                <p className="analysis-note">
                  Pick any two quantitative columns. The scatter panel shows per-entity raw points; the
                  yellow line is the binned median with a p10–p90 band, and the dashed green curve is a
                  LOWESS smooth trend. Pearson r captures linear strength, Spearman ρ catches
                  monotonic-but-nonlinear relationships, distance correlation and mutual information
                  catch non-monotonic ones.
                </p>
                <RelationshipExplorerChart
                  aircraftList={aircraftList}
                  seriesDefs={seriesDefs}
                  xKey={relationshipX}
                  yKey={relationshipY}
                  onXChange={setRelationshipX}
                  onYChange={setRelationshipY}
                  binCount={relationshipBinCount}
                  onBinCountChange={setRelationshipBinCount}
                />
              </Section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="analysis-section">
      <div className="analysis-section-header">{title}</div>
      <div className="analysis-section-body">{children}</div>
    </div>
  );
}
