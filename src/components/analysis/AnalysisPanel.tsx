import { useEffect, useMemo, useState } from 'react';
import type { AircraftDataset } from '../../lib/types';
import { useAircraftStore } from '../../features/aircraft/store';
import { useAnalysisStore } from '../../features/analysis/store';
import { CorrelationMatrixChart } from './CorrelationMatrixChart';
import { RelationshipExplorerChart } from './RelationshipExplorerChart';
import { FleetSummaryTable, type FleetTableColDef } from './FleetSummaryTable';
import { InsightsCards } from './InsightsCards';
import { UNEXPLAINED_DROPS_SECTION_ID, UnexplainedDropsSection, ruleSpansFor } from './UnexplainedDrops';
import { useSatcomMlStore } from '../../features/analysis/useMlInsights';
import type { MlDropEvent } from '../../lib/ml/store';
import { DisconnectionsDashboard } from './DisconnectionsDashboard';
import { allSeriesDefs } from '../../lib/analysis/series';
import { DEFAULT_CORRELATION_MATRIX_KEYS, fieldByKey, roleLabel, roleShown } from '../../lib/analysis/fields';

// `role` names the file column a fleet-table column reads (none: derived).
const FLEET_TABLE_COLS: (FleetTableColDef<AircraftDataset> & { role?: string })[] = [
  { key: 'uavEsNo', role: 'uavEsNo', label: 'UAV Es/No', unit: 'dB', ref: 'esno', get: (a) => a.raw.uavEsNo },
  { key: 'gdtEsNo', role: 'gdtEsNo', label: 'GDT Es/No', unit: 'dB', ref: 'esno', get: (a) => a.raw.gdtEsNo },
  { key: 'gdtRssi', role: 'gdtRssi', label: 'GDT RSSI', unit: 'dBm', ref: 'rssi', get: (a) => a.raw.gdtRssi },
  { key: 'satAngleDeg', label: 'Sat angle', unit: '°', ref: 'plain', get: (a) => a.derived.satAngleDeg },
  { key: 'antRxElevation', role: 'antRxElevation', label: 'RX elev', unit: '°', ref: 'plain', get: (a) => a.raw.antRxElevation },
  { key: 'antTxElevation', role: 'antTxElevation', label: 'TX elev', unit: '°', ref: 'plain', get: (a) => a.raw.antTxElevation },
  { key: 'roll', role: 'roll', label: '|Roll|', unit: '°', ref: 'plain', get: (a) => a.raw.roll, abs: true },
];

/** The fleet table's columns named for the chosen platform (platform1: as above). */
function fleetTableCols(): FleetTableColDef<AircraftDataset>[] {
  return FLEET_TABLE_COLS
    .filter((c) => !c.role || roleShown(c.role))
    .map(({ role, ...c }) => {
      if (!role) return c;
      const name = roleLabel(role, c.abs ? c.label.slice(1, -1) : c.label);
      return { ...c, label: c.abs ? `|${name}|` : name };
    });
}

const SIGNAL_OPTIONS = [
  { key: 'uavEsNo', label: 'UAV Es/No' },
  { key: 'gdtEsNo', label: 'GDT Es/No' },
  { key: 'gdtRssi', label: 'GDT RSSI' },
] as const;

/**
 * Full-screen cross-file analysis modal.
 *
 *   • High-level insight cards (optimal roll, bank-angle penalty, etc.)
 *   • Fleet KPI table with per-flight and combined summary stats
 *   • Multi-variable correlation matrix (Pearson r)
 *   • Relationship explorer: binned mean/median/p10-p90 band + LOWESS trend +
 *     density heatmap + Pearson/Spearman/distance-correlation/mutual-information
 *     readout for any user-chosen X/Y pair
 *
 * The panel is a sibling of the map/3D workspace, gated by the analysis store.
 */
export function AnalysisPanel() {
  const open = useAnalysisStore((s) => s.open);
  const setOpen = useAnalysisStore((s) => s.setOpen);
  const signal = useAnalysisStore((s) => s.signal);
  const setSignal = useAnalysisStore((s) => s.setSignal);
  const relationshipX = useAnalysisStore((s) => s.relationshipX);
  const relationshipY = useAnalysisStore((s) => s.relationshipY);
  const setRelationshipX = useAnalysisStore((s) => s.setRelationshipX);
  const setRelationshipY = useAnalysisStore((s) => s.setRelationshipY);
  const relationshipBinCount = useAnalysisStore((s) => s.relationshipBinCount);
  const setRelationshipBinCount = useAnalysisStore((s) => s.setRelationshipBinCount);
  const correlationMatrixKeys = useAnalysisStore((s) => s.correlationMatrixKeys);
  const setCorrelationMatrixKeys = useAnalysisStore((s) => s.setCorrelationMatrixKeys);
  const toggleCorrelationMatrixKey = useAnalysisStore((s) => s.toggleCorrelationMatrixKey);

  const aircraft = useAircraftStore((s) => s.aircraft);
  const order = useAircraftStore((s) => s.order);
  const visible = useAircraftStore((s) => s.visible);
  const disconnectFieldKey = useAircraftStore((s) => s.disconnectFieldKey);
  const disconnectComparison = useAircraftStore((s) => s.disconnectComparison);
  const disconnectThreshold = useAircraftStore((s) => s.disconnectThreshold);

  // Only include visible aircraft — lets the user scope the analysis by
  // toggling legend chips without leaving the panel.
  const visibleList = useMemo(
    () => order.map((id) => aircraft[id]).filter((a) => !!a && visible[a.id] !== false),
    [order, aircraft, visible],
  );
  // Narrow the whole analysis to one aircraft (one tail of a multi-tail file)
  // without touching the map's visibility toggles.
  const [focusId, setFocusId] = useState<string | null>(null);
  const aircraftList = useMemo(
    () => (focusId && visibleList.some((a) => a.id === focusId)
      ? visibleList.filter((a) => a.id === focusId)
      : visibleList),
    [visibleList, focusId],
  );

  const seriesDefs = useMemo(() => allSeriesDefs(aircraftList), [aircraftList]);
  // Named for the chosen platform; follows the loaded files' column names.
  const fleetCols = useMemo(() => fleetTableCols(), [aircraft]);
  const disconnectField = fieldByKey(disconnectFieldKey);
  const altitudeField = fieldByKey('altitude')!;

  // The module's shared model result (SatcomMlRunner): unexplained drops for
  // the Disconnections tab, limited to the aircraft this panel is showing.
  const mlState = useSatcomMlStore((s) => s.state);
  const mlEventsAll = useSatcomMlStore((s) => s.events);
  const selectAircraft = useAircraftStore((s) => s.select);
  const setClock = useAircraftStore((s) => s.setClock);
  const mlEvents = useMemo(() => {
    const ids = new Set(aircraftList.map((a) => a.id));
    return mlEventsAll.filter((e) => ids.has(e.aircraftId));
  }, [mlEventsAll, aircraftList]);
  // The cross-check against the rule only makes sense when the rule watches
  // the same signal the model explains.
  const ruleSpans = useMemo(
    () => (disconnectField && disconnectFieldKey === signal
      ? ruleSpansFor(aircraftList, disconnectField.get, disconnectComparison, disconnectThreshold)
      : undefined),
    [aircraftList, disconnectField, disconnectFieldKey, signal, disconnectComparison, disconnectThreshold],
  );
  const showOnMap = (ev: MlDropEvent) => {
    setOpen(false);
    selectAircraft(ev.aircraftId);
    setClock(ev.startSec);
  };
  const signalField = fieldByKey(signal);

  const [tab, setTab] = useState<'overview' | 'disconnections'>('overview');
  // "View in Disconnections" opens the tab scrolled to the model's drop list,
  // which sits below the rule-based dashboard.
  const [scrollToDrops, setScrollToDrops] = useState(false);
  useEffect(() => {
    if (tab !== 'disconnections' || !scrollToDrops) return;
    setScrollToDrops(false);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(UNEXPLAINED_DROPS_SECTION_ID)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }, [tab, scrollToDrops]);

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
            {visibleList.length > 1 && (
              <label className="analysis-control">
                <span>Aircraft</span>
                <select value={focusId ?? ''} onChange={(e) => setFocusId(e.target.value || null)}>
                  <option value="">All ({visibleList.length})</option>
                  {visibleList.map((a) => (
                    <option key={a.id} value={a.id}>{a.label}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="analysis-control">
              <span>Signal</span>
              <select value={signal} onChange={(e) => setSignal(e.target.value as any)}>
                {SIGNAL_OPTIONS.filter((o) => roleShown(o.key) || o.key === signal).map((o) => (
                  <option key={o.key} value={o.key}>{roleLabel(o.key, o.label)}</option>
                ))}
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
              <div>No aircraft loaded.</div>
              <div className="analysis-empty-sub">Upload one or more flight files to see statistical analysis.</div>
            </div>
          ) : tab === 'disconnections' ? (
            <>
              <DisconnectionsDashboard
                aircraftList={aircraftList}
                valueGetter={disconnectField?.get ?? (() => new Float64Array(0))}
                altitudeGetter={altitudeField.get}
                comparison={disconnectComparison}
                threshold={disconnectThreshold}
                fieldLabel={disconnectField?.label ?? disconnectFieldKey}
                fieldUnit={disconnectField?.unit ?? ''}
              />
              <UnexplainedDropsSection
                state={mlState}
                events={mlEvents}
                signal={{ label: signalField?.label ?? signal, unit: signalField?.unit ?? '', higherIsBetter: true }}
                inputsText="attitude, satellite geometry, altitude and antenna pointing"
                ruleSpans={ruleSpans}
                onShowOnMap={showOnMap}
              />
            </>
          ) : (
            <>
              <InsightsCards aircraftList={aircraftList} onOpenDisconnections={() => { setTab('disconnections'); setScrollToDrops(true); }} />

              <Section title="Fleet summary">
                <FleetSummaryTable
                  aircraftList={aircraftList}
                  cols={fleetCols}
                  meta={(a) => ({ id: a.id, label: a.label, color: a.color, durationSec: a.meta.durationSec, rowCount: a.meta.rowCount })}
                />
              </Section>

              <Section title="Correlation matrix">
                <p className="analysis-note">
                  Pearson r pooled across visible aircraft. Choose mapped telemetry columns and any
                  numeric extras below (defaults match the standard link-budget view).
                  Strong negative correlations with a signal column (e.g.{' '}
                  {roleLabel('antRxElevation', 'Ant RX elev')} ↔ {roleLabel('uavEsNo', 'UAV Es/No')})
                  often indicate the dominant geometric driver.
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
                  catch non-monotonic ones (e.g. azimuth lobes).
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
