import { useMemo } from 'react';
import type { SupernovaDataset } from '../../lib/types';
import { ParamChart } from './ParamChart';
import { useLiveSample } from '../../features/simulation/useLiveSample';

type Props = { aircraft: SupernovaDataset };

const PALETTE = ['#3498db', '#2ecc71', '#e67e22', '#9b59b6', '#e74c3c', '#1abc9c', '#ffd166', '#34495e'];

/** Extras panel — mirrors the satellite-comms app's ExtrasChart. */
export function ExtrasChart({ aircraft }: Props) {
  const sample = useLiveSample(aircraft.id);

  const entries = useMemo(() => Object.entries(aircraft.raw.extras), [aircraft]);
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
              <ParamChart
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
