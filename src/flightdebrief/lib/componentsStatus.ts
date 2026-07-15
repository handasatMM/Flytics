import type { FlightDebriefDataset } from './types';

export type ComponentStatus = {
  label: string;
  ok: boolean;
};

const TRUTHY = new Set(['true', '1', 'yes']);

function anyFault(flags: string[]): boolean {
  return flags.some((f) => TRUTHY.has((f ?? '').trim().toLowerCase()));
}

/**
 * A component is reported "not ok" for the whole flight if it faults at any point.
 * Order matches the mockup's grid layout (3, 2, 1, then 4 alone on its own row) —
 * a 3-column RTL grid renders the first array entry rightmost.
 */
export function computeComponentStatuses(flight: FlightDebriefDataset): ComponentStatus[] {
  const { component1Fault, component2Fault, component3Fault, component4Fault } = flight.raw;
  return [
    { label: 'רכיב 3', ok: !anyFault(component3Fault) },
    { label: 'רכיב 2', ok: !anyFault(component2Fault) },
    { label: 'רכיב 1', ok: !anyFault(component1Fault) },
    { label: 'רכיב 4', ok: !anyFault(component4Fault) },
  ];
}
