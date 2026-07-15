import type { DisconnectComparison } from '../../lib/analysis/disconnections';

/**
 * Single shared definition of "comm disconnection" for Flight Debrief — channel 1
 * is the primary link, and every tab (overview, event log, communications) that
 * counts disconnections uses this same field/threshold so the numbers agree.
 */
export const DISCONNECT_FIELD = 'channel1Quality' as const;
export const DISCONNECT_COMPARISON: DisconnectComparison = 'below';
export const DISCONNECT_THRESHOLD = 40;

/** A disconnection lasting at least this long counts as "sustained" (>10s). */
export const SUSTAINED_DISCONNECT_SEC = 10;
