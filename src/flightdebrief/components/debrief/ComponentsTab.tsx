import type { FlightDebriefBundle } from '../../lib/apiTypes';

type Props = {
  flight: FlightDebriefBundle;
};

export function ComponentsTab({ flight }: Props) {
  const statuses = flight.stats.components;

  if (statuses.length === 0) {
    return <div className="debrief-tab-placeholder">אין נתוני רכיבים בקובץ זה — בקרוב</div>;
  }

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
