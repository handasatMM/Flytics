import type { RoleSpec } from '../../../lib/schema';

/**
 * Ground-station comms role registry — distinct from the satellite-comms
 * schema (src/lib/schema/roles.ts) and from Supernova's (src/supernova/lib/schema/roles.ts).
 * Reuses the same matching/mapping/import machinery (src/lib/schema/*,
 * SchemaMappingDialog) — same pattern Supernova already established.
 *
 * Only the roles the map/3D view/tower-matching actually need are declared
 * here — matching this codebase's own convention (every role in both the
 * satcom and Supernova registries is `core: true`; there is no precedent for
 * a "core: false, decorative label only" role). The rest of the source
 * schema's ~40 status/signal-strength columns (EncStts, ModemLock, the
 * Fea/BPSM/DAU/IOMG block, Ibit, DistanceFromGround, Vup/Veast/Vnorth,
 * etc.) are deliberately NOT declared as roles — with no synonym match to
 * propose them, the mapping dialog already defaults every one of them to
 * "keep as extra", which is exactly how they end up visible (generically,
 * via TelemetryGrid's "Extra columns" section) without guessing at labels
 * for ambiguous acronyms this module has no special handling for anyway.
 */
export const GROUNDCOM_ROLES: RoleSpec[] = [
  {
    id: 'ts',
    label: 'Timestamp',
    dataType: 'timestamp',
    required: true,
    storage: 'Float64',
    core: true,
    synonyms: ['ts', 'time', 'timestamp', 'acc_time', 'accc_time', 'elapsed', 't', 'time_sec', 'seconds'],
    description: 'Elapsed time (hh:mm:ss) or seconds from first row.',
  },
  {
    id: 'lat',
    label: 'Latitude',
    unit: 'deg',
    dataType: 'numeric',
    required: true,
    storage: 'Float64',
    core: true,
    synonyms: ['lat', 'latitude', 'gps_lat', 'gpslat', 'y', 'position_lat'],
  },
  {
    id: 'lon',
    label: 'Longitude',
    unit: 'deg',
    dataType: 'numeric',
    required: true,
    storage: 'Float64',
    core: true,
    synonyms: ['lon', 'lng', 'long', 'longitude', 'longitud', 'gps_lon', 'gpslon', 'x', 'position_lon'],
  },
  {
    id: 'altitude',
    label: 'Altitude',
    unit: 'ft',
    dataType: 'numeric',
    required: false,
    storage: 'Float64',
    core: true,
    synonyms: ['altitude', 'alt', 'height'],
  },
  {
    id: 'heading',
    label: 'Heading',
    unit: 'deg',
    dataType: 'angle_deg',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['heading', 'yaw', 'hdg', 'course'],
  },
  {
    id: 'pitch',
    label: 'Pitch',
    unit: 'deg',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['pitch', 'theta', 'pitch_deg'],
  },
  {
    id: 'roll',
    label: 'Roll',
    unit: 'deg',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['roll', 'phi', 'bank', 'roll_deg'],
  },
  {
    id: 'gndStationCmd',
    label: 'Ground station',
    dataType: 'categorical',
    required: false,
    storage: 'string',
    core: true,
    synonyms: ['gndstationcmd', 'gnd_station_cmd', 'ground_station_cmd', 'ground_station'],
    description: 'Which ground tower the aircraft is currently linked to (e.g. "Gnd2") — '
      + 'matched against a tower\'s admin-configured number to draw the active link and antenna angles.',
  },
  {
    id: 'gndAntennaElevation',
    label: 'Ground antenna elevation',
    unit: 'deg',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['gndantennaelevation', 'gnd_antenna_elevation', 'ground_antenna_elevation'],
    description: 'The tower\'s own measured pointing angle at the aircraft — elevation above horizontal.',
  },
  {
    id: 'gndAntennaAzimuth',
    label: 'Ground antenna azimuth',
    unit: 'deg',
    dataType: 'angle_deg',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['gndantennaazimuth', 'gnd_antenna_azimuth', 'ground_antenna_azimuth'],
    description: 'The tower\'s own measured pointing angle at the aircraft — azimuth from true north.',
  },
  {
    id: 'adtAntennaElevationCmd',
    label: 'Aircraft antenna elevation (commanded)',
    unit: 'deg',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['adtantennaelevationcmd', 'adt_antenna_elevation_cmd'],
    description: 'The aircraft\'s own commanded antenna pointing angle — elevation above horizontal.',
  },
  {
    id: 'antSelectInd',
    label: 'Selected antenna',
    dataType: 'categorical',
    required: false,
    storage: 'string',
    core: true,
    synonyms: [
      'antselectind', 'ant_select_ind', 'antselectedind', 'ant_selected_ind',
      'antselect', 'ant_select', 'antennaselect', 'antenna_select', 'antennaselectind',
    ],
    description: 'Which of the aircraft\'s two antennas is transmitting right now — '
      + '"Up" (the one on top of the fuselage) or "Down" (the one underneath). '
      + 'Matched case-insensitively; see lib/antenna.ts.',
  },
  {
    id: 'adtAntennaAzimuthInd',
    label: 'Aircraft antenna azimuth (indicated)',
    unit: 'deg',
    dataType: 'angle_deg',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['adtantennaazimuthind', 'adt_antenna_azimuth_ind'],
    description: 'The aircraft\'s own commanded/indicated antenna pointing angle — azimuth from true north.',
  },
];
