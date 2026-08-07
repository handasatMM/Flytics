export type EventLogSeverity = 'normal' | 'critical';

export type EventLogRow = {
  timeSec: number;
  durationSec?: number;
  label: string;
  severity: EventLogSeverity;
};
