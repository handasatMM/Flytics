export type EventLogSeverity = 'normal' | 'critical';

/** Row label for a comm-disconnect event — exported so consumers (e.g. the popout
 * chart's markLine) can pick these rows back out of an already-computed event log
 * without needing to know the label string's exact value independently. The
 * event log itself is now computed server-side (see the backend's event_log.py). */
export const DISCONNECT_EVENT_LABEL = 'ניתוק תקשורת';

export type EventLogRow = {
  timeSec: number;
  durationSec?: number;
  label: string;
  severity: EventLogSeverity;
};
