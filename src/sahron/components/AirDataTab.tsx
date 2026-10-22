import type { SahronFlightBundle } from '../lib/types';
import { SahronTab } from './TabBlocks';

/** Air data — airspeeds, wind, the vertical profile and attitude. The content is described in lib/tabBlocks.ts, which the PDF report
 * renders too. */
export function AirDataTab({ flight }: { flight: SahronFlightBundle }) {
  return <SahronTab tab="airdata" flight={flight} />;
}
