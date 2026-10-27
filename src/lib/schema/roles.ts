/**
 * Role registry.
 *
 * A "role" is a semantic slot the application knows how to use
 * (e.g. the map needs something that plays the role of `lat`).
 * Adding a new role is one entry here; auto-mapper and the UI pick it up
 * without changes.
 *
 * Data types:
 *   - 'numeric'   — continuous Float64/Float32
 *   - 'angle_deg' — numeric with angular wrap semantics (heading, azimuth)
 *   - 'timestamp' — hh:mm:ss elapsed text OR ISO OR elapsed seconds
 *   - 'date'      — calendar date only, no time-of-day (e.g. dd/mm/yyyy)
 *   - 'categorical' — low-cardinality string enum
 *   - 'text'      — arbitrary string
 *   - 'boolean'   — true/false-ish string (yes/no, 1/0, true/false)
 */

export type RoleDataType = 'numeric' | 'angle_deg' | 'timestamp' | 'date' | 'categorical' | 'text' | 'boolean';

export type RoleSpec = {
  id: string;                // canonical id used throughout the code
  label: string;             // display label in UI
  unit?: string;             // free-text unit hint
  dataType: RoleDataType;
  required: boolean;         // if true, import fails without it
  synonyms: string[];        // case-insensitive name variants for auto-detect
  description?: string;
  // Typed-array kind used for storage once mapped.
  storage: 'Float64' | 'Float32' | 'string';
  // If true, the role is part of the "core" schema used by map / 3D / derived metrics.
  core: boolean;
  // If true, any profiled column type is accepted (an id that happens to look numeric).
  anyType?: boolean;
};

// NOTE: keep synonyms lowercase — the matcher normalizes both sides.
export const ROLES: RoleSpec[] = [
  {
    id: 'ts',
    label: 'Timestamp',
    dataType: 'timestamp',
    required: true,
    storage: 'Float64',
    core: true,
    synonyms: ['ts', 'time', 'timestamp', 'elapsed', 't', 'time_sec', 'seconds'],
    description: 'Elapsed time (hh:mm:ss) or seconds from first row.',
  },
  {
    id: 'tailId',
    label: 'Tail / terminal ID',
    dataType: 'text',
    required: false,
    storage: 'string',
    core: false,
    anyType: true,
    synonyms: ['terminal_long_id', 'terminal_id', 'tail', 'tail_id', 'tail_number', 'tailnumber', 'platform_id'],
    description: 'Splits one file into one flight per tail (multi-tail platforms).',
  },
  {
    id: 'lat',
    label: 'Latitude',
    unit: 'deg',
    dataType: 'numeric',
    required: true,
    storage: 'Float64',
    core: true,
    synonyms: ['lat', 'latitude', 'gps_lat', 'gpslat', 'y', 'position_lat', 'location_lat'],
  },
  {
    id: 'lon',
    label: 'Longitude',
    unit: 'deg',
    dataType: 'numeric',
    required: true,
    storage: 'Float64',
    core: true,
    synonyms: ['lon', 'lng', 'long', 'longitude', 'gps_lon', 'gpslon', 'x', 'position_lon', 'location_long', 'location_lon'],
  },
  {
    id: 'heading',
    label: 'Heading',
    unit: 'deg',
    dataType: 'angle_deg',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['heading', 'yaw', 'uav heading', 'uav_heading', 'hdg', 'course', 'yaw_angle'],
  },
  {
    id: 'pitch',
    label: 'Pitch',
    unit: 'deg',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['pitch', 'theta', 'pitch_deg', 'pitch_angle'],
  },
  {
    id: 'roll',
    label: 'Roll',
    unit: 'deg',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['roll', 'phi', 'bank', 'roll_deg', 'roll_angle'],
  },
  {
    id: 'gpsAlt',
    label: 'GPS altitude',
    unit: 'ft',
    dataType: 'numeric',
    required: false,
    storage: 'Float64',
    core: true,
    synonyms: ['gpsalt', 'gps_alt', 'gps altitude', 'altitude_gps', 'alt_gps'],
  },
  {
    id: 'baroAlt',
    label: 'Baro altitude',
    unit: 'ft',
    dataType: 'numeric',
    required: false,
    storage: 'Float64',
    core: true,
    synonyms: ['baroalt', 'baro_alt', 'baro altitude', 'altitude_baro', 'alt_baro', 'pressure_alt'],
  },
  {
    id: 'antMechAzimuth',
    label: 'Antenna mech azimuth',
    unit: 'deg',
    dataType: 'angle_deg',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['antmechazimuth', 'ant_mech_az', 'antenna_az', 'antenna_azimuth', 'ant_az'],
  },
  {
    id: 'antRxElevation',
    label: 'Antenna RX elevation',
    unit: 'deg',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['antrxelevation', 'ant_rx_el', 'rx_elev', 'antenna_rx_elevation'],
  },
  {
    id: 'antTxElevation',
    label: 'Antenna TX elevation',
    unit: 'deg',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['anttxelevation', 'ant_tx_el', 'tx_elev', 'antenna_tx_elevation'],
  },
  {
    id: 'uavEsNo',
    label: 'UAV Es/No',
    unit: 'dB',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['uavesno', 'uav_esno', 'uav es/no', 'uav_snr', 'terminal_rx_ebno'],
  },
  {
    id: 'gdtEsNo',
    label: 'GDT Es/No',
    unit: 'dB',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['gdtesno', 'gdt_esno', 'gdt es/no', 'gdt_snr', 'ground_esno', 'hub_terminal_rx_ebno'],
  },
  {
    id: 'gdtRssi',
    label: 'GDT RSSI',
    unit: 'dBm',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['gdtrssi', 'gdt_rssi', 'rssi', 'ground_rssi'],
  },
  {
    id: 'inboundDataRate',
    label: 'Inbound data rate',
    dataType: 'categorical',
    required: false,
    storage: 'string',
    core: true,
    synonyms: ['inbounddatarate', 'inbound_rate', 'data_rate', 'link_rate', 'rate'],
  },
];

/**
 * Lookup helpers. Normalized for robust fuzzy matching.
 *
 * All take an optional `roles` list (defaulting to the satellite-comms `ROLES` above) so
 * other apps (e.g. Supernova) can reuse the same matching logic against their own role
 * registry instead of duplicating it.
 */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\s_\-\.\/]+/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function buildSynonymIndex(roles: RoleSpec[]): Map<string, string> {
  const idx = new Map<string, string>();
  for (const role of roles) {
    for (const syn of [role.id, ...role.synonyms]) {
      idx.set(normalizeName(syn), role.id);
    }
  }
  return idx;
}

/** Return the role id whose synonyms exactly match a normalized column name. */
export function exactRoleMatch(columnName: string, roles: RoleSpec[] = ROLES): string | null {
  return buildSynonymIndex(roles).get(normalizeName(columnName)) ?? null;
}

export function getRole(id: string, roles: RoleSpec[] = ROLES): RoleSpec | undefined {
  return roles.find(r => r.id === id);
}

export function requiredRoles(roles: RoleSpec[] = ROLES): RoleSpec[] {
  return roles.filter(r => r.required);
}
