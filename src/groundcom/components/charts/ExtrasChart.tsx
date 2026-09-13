import { useMemo } from 'react';
import type { GroundComDataset } from '../../lib/types';
import { SingleParamChart } from './SingleParamChart';
import { useLiveSample } from '../../features/simulation/useLiveSample';

type Props = { aircraft: GroundComDataset };

const PALETTE = ['#3498db', '#2ecc71', '#e67e22', '#9b59b6', '#e74c3c', '#1abc9c', '#ffd166', '#34495e'];

/** Forked from the base app's ExtrasChart.tsx against this module's own
 * dataset/useLiveSample — schema-agnostic otherwise (reads aircraft.raw.extras
 * generically), so the port is close to a straight import-path swap. This is
 * where the ~40 non-core groundcom columns (EncStts, ModemLock, the Fea/
 * BPSM/DAU/signal-strength block, Ibit, DistanceFromGround, etc.) become
 * visible — they were never given dedicated roles (see lib/schema/roles.ts),
 * so they land here via the mapping dialog's default "keep as extra". */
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
