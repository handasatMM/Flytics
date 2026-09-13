import { useMemo, useState } from 'react';
import type { GroundComDataset } from '../../lib/types';
import { useGroundComStore } from '../../features/aircraft/store';
import { useGroundComAnalysisStore } from '../../features/analysis/store';
import { CorrelationMatrixChart } from '../../../components/analysis/CorrelationMatrixChart';
import { RelationshipExplorerChart } from '../../../components/analysis/RelationshipExplorerChart';
import { FleetSummaryTable, type FleetTableColDef } from '../../../components/analysis/FleetSummaryTable';
import { DisconnectionsDashboard } from '../../../components/analysis/DisconnectionsDashboard';
import { InsightsCards } from './InsightsCards';
import { allSeriesDefs } from '../../lib/analysis/series';
import { DEFAULT_CORRELATION_MATRIX_KEYS, fieldByKey } from '../../lib/analysis/fields';

const FLEET_TABLE_COLS: FleetTableColDef<GroundComDataset>[] = [
  { key: 'elevationDeltaDeg', label: 'Elevation mismatch', unit: 'deg', ref: 'plain', get: (a) => a.derived.elevationDeltaDeg },
  { key: 'azimuthDeltaDeg', label: 'Azimuth mismatch', unit: 'deg', ref: 'plain', get: (a) => a.derived.azimuthDeltaDeg },
  { key: 'gndAntennaElevation', label: 'Ground elev', unit: 'deg', ref: 'plain', get: (a) => a.raw.gndAntennaElevation },
  { key: 'adtAntennaElevationCmd', label: 'Aircraft elev', unit: 'deg', ref: 'plain', get: (a) => a.raw.adtAntennaElevationCmd },
  { key: 'roll', label: '|Roll|', unit: 'deg', ref: 'plain', get: (a) => a.raw.roll, abs: true },
  { key: 'altitude', label: 'Altitude', unit: 'ft', ref: 'plain', get: (a) => a.raw.altitude },
];

/**
 * Full-screen cross-file analysis modal — forked from the base app's
 * AnalysisPanel.tsx. Reuses CorrelationMatrixChart / RelationshipExplorerChart
 * / FleetSummaryTable / DisconnectionsDashboard UNCHANGED (they're already
 * generic over the dataset type, no satcom coupling — see their own doc
 * comments). No "Signal" selector and no ML-insights card: this module has
 * no continuous link-quality metric, and there's no /mlapi/groundcom/*
 * backend endpoint to opt into yet.
 */
export function AnalysisPanel() {
  const open = useGroundComAnalysisStore((s) => s.open);
  const setOpen = useGroundComAnalysisStore((s) => s.setOpen);
  const relationshipX = useGroundComAnalysisStore((s) => s.relationshipX);
  const relationshipY = useGroundComAnalysisStore((s) => s.relationshipY);
  const setRelationshipX = useGroundComAnalysisStore((s) => s.setRelationshipX);
  const setRelationshipY = useGroundComAnalysisStore((s) => s.setRelationshipY);
  const relationshipBinCount = useGroundComAnalysisStore((s) => s.relationshipBinCount);
  const setRelationshipBinCount = useGroundComAnalysisStore((s) => s.setRelationshipBinCount);
  const correlationMatrixKeys = useGroundComAnalysisStore((s) => s.correlationMatrixKeys);
  const setCorrelationMatrixKeys = useGroundComAnalysisStore((s) => s.setCorrelationMatrixKeys);
  const toggleCorrelationMatrixKey = useGroundComAnalysisStore((s) => s.toggleCorrelationMatrixKey);

  const aircraft = useGroundComStore((s) => s.aircraft);
  const order = useGroundComStore((s) => s.order);
  const visible = useGroundComStore((s) => s.visible);
  const disconnectFieldKey = useGroundComStore((s) => s.disconnectFieldKey);
  const disconnectComparison = useGroundComStore((s) => s.disconnectComparison);
  const disconnectThreshold = useGroundComStore((s) => s.disconnectThreshold);

  const aircraftList = useMemo(
    () => order.map((id) => aircraft[id]).filter((a) => !!a && visible[a.id] !== false),
    [order, aircraft, visible],
  );

  const seriesDefs = useMemo(() => allSeriesDefs(aircraftList), [aircraftList]);
  const disconnectField = fieldByKey(disconnectFieldKey);
  const altitudeField = fieldByKey('altitude')!;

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
              {aircraftList.length} of {order.length} aircraft · cross-file correlations & relationship explorer
            </span>
          </div>
          <div className="analysis-controls">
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
              <div>No aircraft loaded.</div>
              <div className="analysis-empty-sub">Upload one or more flight files to see statistical analysis.</div>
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

              <Section title="Fleet summary">
                <FleetSummaryTable
                  aircraftList={aircraftList}
                  cols={FLEET_TABLE_COLS}
                  meta={(a) => ({ id: a.id, label: a.label, color: a.color, durationSec: a.meta.durationSec, rowCount: a.meta.rowCount })}
                />
              </Section>

              <Section title="Correlation matrix">
                <p className="analysis-note">
                  Pearson r pooled across visible aircraft. Choose mapped telemetry columns and any
                  numeric extras below. A strong correlation between roll and elevation/azimuth
                  mismatch usually points at a geometric driver worth investigating.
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
                  Pick any two quantitative columns. The scatter panel shows per-aircraft raw points; the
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
