import { useMemo } from 'react';
import type { AircraftDataset } from '../../lib/types';
import { SingleParamChart } from './SingleParamChart';
import { useLiveSample } from '../../features/simulation/useLiveSample';
import { platformMainChartColumns } from '../../lib/satcomColumnNames';

type Props = { aircraft: AircraftDataset };

const PALETTE = ['#3498db', '#2ecc71', '#e67e22', '#9b59b6', '#e74c3c', '#1abc9c', '#ffd166', '#34495e'];

/**
 * Extras panel — one chart per numeric extra column, a live-value list for
 * string extras. No picker: everything renders immediately. If you only have a
 * few extras this reads much cleaner than the old multi-line chart with chips.
 */
export function ExtrasChart({ aircraft }: Props) {
  const sample = useLiveSample(aircraft.id);

  // Columns the platform draws among the main graphs (platform2's antenna
  // pointing) are not repeated here.
  const entries = useMemo(() => {
    const main = new Set(platformMainChartColumns().map((c) => c.column));
    return Object.entries(aircraft.raw.extras).filter(([col]) => !main.has(col));
  }, [aircraft]);
  const numericExtras = entries.filter(([_, ex]) => ex.kind === 'numeric');
  const stringExtras = entries.filter(([_, ex]) => ex.kind === 'string');

  if (entries.length === 0) {
    return (
      <div className="extras-empty">
        No extra columns in this file.
        <br />
        <span className="extras-empty-sub">
          Columns kept as extras during import appear here.
        </span>
      </div>
    );
  }

  return (
    <div className="charts-panel">
      {numericExtras.length > 0 && (
        <div className="chart-section">
          <div className="chart-section-header">Numeric extras</div>
          <div className="chart-section-body">
            {numericExtras.map(([col], i) => (
              <SingleParamChart
                key={col}
                aircraft={aircraft}
                field={col}
                label={col}
                color={PALETTE[i % PALETTE.length]}
              />
            ))}
          </div>
        </div>
      )}

      {stringExtras.length > 0 && (
        <div className="chart-section">
          <div className="chart-section-header">String extras (current value)</div>
          <div className="extras-string-list">
            {stringExtras.map(([col]) => {
              const live = sample?.extras[col];
              const val = live && live.kind === 'string' ? live.value : '—';
              return (
                <div key={col} className="extras-string-row">
                  <span className="extras-string-col">{col}</span>
                  <span className="extras-string-val">{val || '—'}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
