import type { SahronFlightBundle } from '../lib/types';
import { SahronTab } from './TabBlocks';

/** Engine health — cylinder balance, power and oil. The content is described in lib/tabBlocks.ts, which the PDF report
 * renders too. */
export function EngineTab({ flight }: { flight: SahronFlightBundle }) {
  return <SahronTab tab="engine" flight={flight} />;
}
