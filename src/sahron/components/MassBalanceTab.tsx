import type { SahronFlightBundle } from '../lib/types';
import { SahronTab } from './TabBlocks';

/** Weight and balance — mass and centre of gravity as fuel burns. The content is described in lib/tabBlocks.ts, which the PDF report
 * renders too. */
export function MassBalanceTab({ flight }: { flight: SahronFlightBundle }) {
  return <SahronTab tab="massbalance" flight={flight} />;
}
