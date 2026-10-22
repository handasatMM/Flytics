import type { SahronFlightBundle } from '../lib/types';
import { SahronTab } from './TabBlocks';

/** The fuel system — the fuel budget from two independent sources, flow, pressure and the pumps. The content is described in lib/tabBlocks.ts, which the PDF report
 * renders too. */
export function FuelSystemTab({ flight }: { flight: SahronFlightBundle }) {
  return <SahronTab tab="fuelsystem" flight={flight} />;
}
