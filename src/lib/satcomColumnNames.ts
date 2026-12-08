/**
 * The column names a satcom platform's files use, by role — what the whole
 * module shows for that platform instead of the built-in (platform1) names.
 *
 * A platform listed here is shown in its own words everywhere: graph titles,
 * the telemetry panel, the analysis pickers and tables, the disconnection
 * picker, the column window. A role it has no column for is left out of the
 * pickers. A platform not listed here (platform1) keeps the built-in names,
 * exactly as before.
 *
 * Its other columns (Modem_Temp, GPS_Status, Sat_In_Use, …) are kept as
 * extras under their own names, so they need no entry.
 */
const PLATFORM_COLUMN_NAMES: Record<string, Record<string, string>> = {
  platform2: {
    ts: 'Timestamp',
    tailId: 'Terminal_Long_ID',
    lat: 'Location_Lat',
    lon: 'Location_Long',
    pitch: 'Pitch_Angle',
    roll: 'Roll_Angle',
    heading: 'Yaw_Angle',
    uavEsNo: 'Terminal_Rx_Ebno',
    gdtEsNo: 'Hub_Terminal_Rx_Ebno',
  },
};

/**
 * Columns a platform's files keep as extras that are still drawn among the
 * main graphs (Charts tab, Geometry), not in the Extras tab.
 */
export type MainChartColumn = { column: string; unit: string; color: string };
const PLATFORM_MAIN_CHART_COLUMNS: Record<string, MainChartColumn[]> = {
  platform2: [
    { column: 'Antenna_Pointing_Vertical', unit: 'deg', color: '#3498db' },
    { column: 'Antenna_Pointing_Horizontal', unit: 'deg', color: '#1abc9c' },
  ],
};

/**
 * Platforms whose files are sampled sparsely (platform2: a reading about
 * every 30 s). Their graphs are drawn as a smooth curve through the samples,
 * broken where the data has a gap.
 */
const SPARSE_SAMPLING_PLATFORMS = new Set(['platform2']);

let active: Record<string, string> | null = null;
let sparse = false;
let activeMainCharts: MainChartColumn[] = [];

/** Set when a platform is chosen on the satcom entry screen; null on leaving it. */
export function setSatcomColumnPlatform(platformId: string | null): void {
  active = (platformId && PLATFORM_COLUMN_NAMES[platformId]) || null;
  activeMainCharts = (platformId && PLATFORM_MAIN_CHART_COLUMNS[platformId]) || [];
  sparse = !!platformId && SPARSE_SAMPLING_PLATFORMS.has(platformId);
}

/** True when the chosen platform has its own column names (platform2). */
export function platformHasOwnNames(): boolean {
  return active !== null;
}

/** True when the chosen platform's graphs are smoothed (platform2). */
export function platformSmoothCharts(): boolean {
  return sparse;
}

/** True when the chosen platform's graphs show one flight at a time —
 * the one the timeline is in (platform2: a terminal's file holds many). */
export function platformChartsBySegment(): boolean {
  return sparse;
}

/** The chosen platform's extra columns drawn among the main graphs. */
export function platformMainChartColumns(): MainChartColumn[] {
  return activeMainCharts;
}

/** The chosen platform's column for a role, or undefined. */
export function platformColumnName(role: string): string | undefined {
  return active?.[role];
}
