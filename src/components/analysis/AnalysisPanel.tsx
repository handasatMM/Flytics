import { useMemo } from 'react';
import { useAircraftStore } from '../../features/aircraft/store';
import { useAnalysisStore } from '../../features/analysis/store';
import { OptimalRollChart } from './OptimalRollChart';
import { CorrelationMatrixChart } from './CorrelationMatrixChart';
import { RegressionChart } from './RegressionChart';
import { FleetSummaryTable } from './FleetSummaryTable';
import { InsightsCards } from './InsightsCards';

/**
 * Full-screen cross-file analysis modal.
 *
 * Focused on the views that give the most actionable answers:
 *   • High-level insight cards (optimal roll, bank-angle penalty, etc.)
 *   • Fleet KPI table with per-flight and combined summary stats
 *   • Optimal-roll binned curve with 3 dB band highlight
 *   • Multi-variable correlation matrix (Pearson r)
 *   • Configurable OLS regression with user-selected X / Y
 *
 * The panel is a sibling of the map/3D workspace, gated by the analysis store.
 */
export function AnalysisPanel() {
  const open = useAnalysisStore((s) => s.open);
  const setOpen = useAnalysisStore((s) => s.setOpen);
  const signal = useAnalysisStore((s) => s.signal);
  const setSignal = useAnalysisStore((s) => s.setSignal);
  const mode = useAnalysisStore((s) => s.mode);
  const setMode = useAnalysisStore((s) => s.setMode);

  const aircraft = useAircraftStore((s) => s.aircraft);
  const order = useAircraftStore((s) => s.order);
  const visible = useAircraftStore((s) => s.visible);

  // Only include visible aircraft — lets the user scope the analysis by
  // toggling legend chips without leaving the panel.
  const aircraftList = useMemo(
    () => order.map((id) => aircraft[id]).filter((a) => !!a && visible[a.id] !== false),
    [order, aircraft, visible],
  );

  if (!open) return null;

  return (
    <div className="analysis-overlay" role="dialog" aria-modal="true" aria-label="Statistical analysis">
      <div className="analysis-modal">
        <div className="analysis-header">
          <div className="analysis-title">
            <span className="analysis-icon">📊</span>
            Statistical Analysis
            <span className="analysis-subtitle">
              {aircraftList.length} of {order.length} aircraft · cross-file correlations, optimal-roll, link-budget regression
            </span>
          </div>
          <div className="analysis-controls">
            <label className="analysis-control">
              <span>Signal</span>
              <select value={signal} onChange={(e) => setSignal(e.target.value as any)}>
                <option value="uavEsNo">UAV Es/No</option>
                <option value="gdtEsNo">GDT Es/No</option>
                <option value="gdtRssi">GDT RSSI</option>
              </select>
            </label>
            <label className="analysis-control">
              <span>View</span>
              <select value={mode} onChange={(e) => setMode(e.target.value as any)}>
                <option value="fleet">Fleet combined</option>
                <option value="per-aircraft">Per aircraft</option>
              </select>
            </label>
            <button className="sd-btn sd-btn-ghost" onClick={() => setOpen(false)} title="Close (Esc)">Close</button>
          </div>
        </div>

        <div className="analysis-body">
          {aircraftList.length === 0 ? (
            <div className="analysis-empty">
              <div style={{ fontSize: 36, marginBottom: 12 }}>📈</div>
              <div>No aircraft loaded.</div>
              <div className="analysis-empty-sub">Upload one or more flight files to see statistical analysis.</div>
            </div>
          ) : (
            <>
              <InsightsCards aircraftList={aircraftList} />

              <Section title="Fleet summary">
                <FleetSummaryTable aircraftList={aircraftList} />
              </Section>

              <Section title="Optimal roll angle">
                <p className="analysis-note">
                  Mean {labelFor(signal)} per 2° roll bin. The highlighted band is the
                  span where the mean stays within 3 dB of the peak — the recommended
                  operating envelope. Gray bars show sample count per bin; narrow peaks
                  with few samples should be interpreted cautiously.
                </p>
                <OptimalRollChart
                  aircraftList={aircraftList}
                  perAircraft={mode === 'per-aircraft'}
                />
              </Section>

              <Section title="Correlation matrix">
                <p className="analysis-note">
                  Pearson r pooled across visible aircraft. Choose mapped telemetry columns and any
                  numeric extras below (defaults match the standard link-budget view).
                  Strong negative correlations with a signal column (e.g. Ant RX elev ↔
                  UAV Es/No) often indicate the dominant geometric driver.
                </p>
                <CorrelationMatrixChart aircraftList={aircraftList} />
              </Section>

              <Section title="Custom regression">
                <p className="analysis-note">
                  Pick any two quantitative columns (mapped roles or numeric extras) for
                  <code> Y = slope · X + intercept</code>. The r² value summarizes how much of Y&apos;s
                  variance is explained by X alone. Points are per-aircraft; the dashed yellow line is the fleet-combined fit.
                </p>
                <RegressionChart aircraftList={aircraftList} />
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

function labelFor(signal: string): string {
  if (signal === 'uavEsNo') return 'UAV Es/No';
  if (signal === 'gdtEsNo') return 'GDT Es/No';
  if (signal === 'gdtRssi') return 'GDT RSSI';
  return signal;
}
