import { useMemo } from 'react';
import { computeComponentStatuses } from '../../lib/componentsStatus';
import type { FlightDebriefDataset } from '../../lib/types';

type Props = {
  flight: FlightDebriefDataset;
};

export function ComponentsTab({ flight }: Props) {
  const statuses = useMemo(() => computeComponentStatuses(flight), [flight]);

  return (
    <div className="debrief-component-grid">
      {statuses.map((c) => (
        <div key={c.label} className={`debrief-component-tile ${c.ok ? 'ok' : 'fault'}`}>
          <div className="debrief-component-label">{c.label}</div>
          <div className="debrief-component-status">{c.ok ? 'תקין' : 'לא תקין'}</div>
        </div>
      ))}
    </div>
  );
}
