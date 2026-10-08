import type { RoleSpec } from '../../../lib/schema';

/**
 * סהרון role registry — its own schema, deliberately not שובל's.
 *
 * שובל's roles (backend/flightdebrief/app/lib/fd_roles.py) are built around a
 * comms-equipped platform: channel quality, link loss, satellite count, flight
 * mode, weight-on-wheels. סהרון's export carries source columns for **none**
 * of those — 23 of those 31 roles would sit permanently empty — but it carries
 * a detailed piston-propulsion, fuel-system and mass/balance picture that שובל
 * has no slot for at all. So this registry drops the former and declares the
 * latter, which is the same per-module independence satcom, Supernova and
 * Ground Comms already have (see src/groundcom/lib/schema/roles.ts).
 *
 * Reuses the shared matching/mapping machinery unchanged (src/lib/schema/*,
 * SchemaMappingDialog).
 *
 * SYNONYMS: `normalizeName` strips whitespace, `_`, `-`, `.`, `/` and every
 * non-alphanumeric character, so "Position.Lat[Degrees]" normalizes to
 * "positionlatdegrees". Each role therefore lists the real column name from
 * the סהרון export first — that is what makes auto-detection an exact
 * (confidence 1.00) match rather than a fuzzy guess — followed by the generic
 * aliases, so a differently-named export still matches.
 *
 * NOT declared, deliberately: APMain, TPMain, SystemGpsTime.GpsTime.Seconds
 * and SystemGpsTime.SystemTimeSource. Their meaning is ambiguous from the name
 * alone, and with no synonym match the mapping dialog already defaults them to
 * "keep as extra" — which is how they stay visible (and usable in a personal
 * dashboard card) without this module inventing a label for them. Same
 * convention Ground Comms follows for its ~40 unmapped status columns.
 */

/** Which tab/analysis a role feeds. Tabs are driven off this rather than off
 * hardcoded column lists, so adding a role surfaces it without touching the UI. */
export type SahronRoleGroup =
  | 'flight'        // map, overview, time base
  | 'airdata'       // airspeed, climb, wind, outside air
  | 'attitude'      // roll/pitch/heading
  | 'engine'        // piston engine health
  | 'fuel'          // fuel system and pumps
  | 'electrical'    // generation and ignition
  | 'massBalance';  // weight and centre of gravity

/** Unit conversions applied once at import, so every consumer downstream reads
 * the same unit the role's `unit` field advertises. The source export mixes
 * radians, metres and m/s with feet and knots. */
export type SahronConversion = 'radToDeg' | 'mToFt' | 'msToKnots';

export type SahronRoleSpec = RoleSpec & {
  group: SahronRoleGroup;
  convert?: SahronConversion;
};

export const SAHRON_ROLES: SahronRoleSpec[] = [
  // ---- flight: the time base, the track, the altitude ----------------------
  {
    id: 'timestamp',
    label: 'חותמת זמן',
    group: 'flight',
    dataType: 'timestamp',
    required: true,
    storage: 'Float64',
    core: true,
    synonyms: ['timestamp', 'packet date', 'system date', 'systemtime', 'ts', 'time', 'date'],
    description: 'חותמת הזמן של הדגימה. בקובץ סהרון: "2026-07-02 06:19:24.737000 +00:00".',
  },
  {
    id: 'lat',
    label: 'קו רוחב',
    unit: 'deg',
    group: 'flight',
    dataType: 'numeric',
    required: true,
    storage: 'Float64',
    core: true,
    synonyms: [
      'position.lat[degrees]', 'position.lat[radians]', 'position.lat', 'positionlat',
      'lat', 'latitude',
    ],
    description: 'רדיאנים או מעלות — היחידה נקראת מתוך שם העמודה ומומרת בייבוא.',
  },
  {
    id: 'lon',
    label: 'קו אורך',
    unit: 'deg',
    group: 'flight',
    dataType: 'numeric',
    required: true,
    storage: 'Float64',
    core: true,
    synonyms: [
      'position.lon[degrees]', 'position.lon[radians]', 'position.lon', 'positionlon',
      'lon', 'lng', 'longitude',
    ],
    description: 'רדיאנים או מעלות — היחידה נקראת מתוך שם העמודה ומומרת בייבוא.',
  },
  {
    id: 'altitude',
    label: 'גובה ברומטרי',
    unit: 'ft',
    group: 'flight',
    dataType: 'numeric',
    required: false,
    storage: 'Float64',
    core: true,
    synonyms: ['data.baroalt[feet]', 'databaroalt', 'baroalt', 'altitude', 'alt'],
  },
  {
    id: 'altitudeGps',
    label: 'גובה GPS',
    unit: 'ft',
    group: 'flight',
    dataType: 'numeric',
    required: false,
    storage: 'Float64',
    core: true,
    convert: 'mToFt',
    synonyms: ['position.alt[meters]', 'position.alt', 'positionalt', 'altitudegps', 'gpsalt'],
    description: 'המקור במטרים — מומר לרגל בייבוא כדי להשתוות לגובה הברומטרי.',
  },
  {
    id: 'groundSpeed',
    label: 'מהירות קרקעית',
    unit: 'kt',
    group: 'flight',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    convert: 'msToKnots',
    // NOT the bare 'speed': the matcher scores a substring hit, and
    // 'windstatuswindspeeddirectiondegrees' contains it — which mapped the wind
    // direction column onto ground speed. Same trap as the single-letter 'y'
    // synonym that claimed latitude in the backend's own registry.
    synonyms: ['groundvelocity.speed[meterspersecond]', 'groundvelocity.speed', 'groundspeed', 'gs'],
    description: 'המקור במ/ש — מומר לקשר בייבוא.',
  },

  // ---- airdata -------------------------------------------------------------
  {
    id: 'ias',
    label: 'מהירות מדודה (IAS)',
    unit: 'kt',
    group: 'airdata',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['data.ias[knots]', 'data.ias', 'ias', 'indicatedairspeed'],
  },
  {
    id: 'tas',
    label: 'מהירות אמת (TAS)',
    unit: 'kt',
    group: 'airdata',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    convert: 'msToKnots',
    synonyms: ['data.tas[meterspersecond]', 'data.tas', 'tas', 'trueairspeed'],
    description: 'המקור במ/ש — מומר לקשר כדי להשתוות ל-IAS ולמהירות הקרקעית.',
  },
  {
    id: 'climbRate',
    label: 'קצב נסיקה',
    unit: 'ft/min',
    group: 'airdata',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['data.roc[feetperminute]', 'data.roc', 'roc', 'climbrate', 'verticalspeed', 'vs'],
  },
  {
    id: 'outsideAirTemp',
    label: 'טמפרטורת אוויר חיצוני',
    unit: '°C',
    group: 'airdata',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['outsidetemperature[celsius]', 'outsidetemperature', 'oat', 'outsideairtemp'],
  },
  {
    id: 'baroPressure',
    label: 'לחץ ברומטרי',
    unit: 'kPa',
    group: 'airdata',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['bap[kilopascal]', 'bap', 'baropressure', 'barometricpressure'],
  },
  {
    id: 'windDirection',
    label: 'כיוון רוח',
    unit: 'deg',
    group: 'airdata',
    dataType: 'angle_deg',
    required: false,
    storage: 'Float32',
    core: true,
    convert: 'radToDeg',
    synonyms: [
      'windstatus.windspeed.direction[radians]', 'windstatus.windspeed.direction[degrees]',
      'windstatus.windspeed.direction', 'windspeeddirection', 'winddirection', 'winddir',
    ],
    description: 'המקור ברדיאנים — מומר למעלות בייבוא.',
  },
  {
    id: 'windSpeed',
    label: 'מהירות רוח',
    unit: 'kt',
    group: 'airdata',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    convert: 'msToKnots',
    synonyms: ['windstatus.windspeed.speed[meterspersecond]', 'windstatus.windspeed.speed', 'windspeed'],
  },

  // ---- attitude ------------------------------------------------------------
  {
    id: 'roll',
    label: 'גלגול (Roll)',
    unit: 'deg',
    group: 'attitude',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    convert: 'radToDeg',
    synonyms: ['attitude.phi[radians]', 'attitude.phi[degrees]', 'attitude.phi', 'phi', 'roll', 'bank'],
    description: 'המקור ברדיאנים — מומר למעלות בייבוא.',
  },
  {
    id: 'pitch',
    label: 'עילרוד (Pitch)',
    unit: 'deg',
    group: 'attitude',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    convert: 'radToDeg',
    synonyms: ['attitude.theta[radians]', 'attitude.theta[degrees]', 'attitude.theta', 'theta', 'pitch'],
  },
  {
    id: 'heading',
    label: 'כיוון (Heading)',
    unit: 'deg',
    group: 'attitude',
    dataType: 'angle_deg',
    required: false,
    storage: 'Float32',
    core: true,
    convert: 'radToDeg',
    synonyms: ['attitude.psi[radians]', 'attitude.psi[degrees]', 'attitude.psi', 'psi', 'heading', 'yaw', 'hdg'],
  },
  {
    id: 'yawRate',
    label: 'קצב סבסוב',
    unit: 'deg/s',
    group: 'attitude',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    convert: 'radToDeg',
    synonyms: ['psirate[radianspersecond]', 'psirate[degreespersecond]', 'psirate', 'yawrate', 'headingrate'],
  },

  // ---- engine: the part שובל has no equivalent of at all -------------------
  {
    id: 'rpm',
    label: 'סל"ד מנוע',
    unit: 'RPM',
    group: 'engine',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['rpm[revolutionsperminute]', 'rpm', 'enginerpm', 'enginespeed'],
  },
  {
    id: 'throttle',
    label: 'מצערת',
    unit: '%',
    group: 'engine',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['aeror3control.ecucontrol.throttle', 'ecucontrol.throttle', 'throttle'],
  },
  {
    id: 'cht1',
    label: 'טמפ\' ראש צילינדר 1',
    unit: '°C',
    group: 'engine',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['cht1[celsius]', 'cht1', 'cylinderheadtemp1'],
  },
  {
    id: 'cht2',
    label: 'טמפ\' ראש צילינדר 2',
    unit: '°C',
    group: 'engine',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['cht2[celsius]', 'cht2', 'cylinderheadtemp2'],
  },
  {
    id: 'cht3',
    label: 'טמפ\' ראש צילינדר 3',
    unit: '°C',
    group: 'engine',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['cht3[celsius]', 'cht3', 'cylinderheadtemp3'],
  },
  {
    id: 'intakeAirTemp',
    label: 'טמפ\' אוויר יניקה',
    unit: '°C',
    group: 'engine',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['iat[celsius]', 'iat', 'intakeairtemp'],
  },
  {
    id: 'oilTemp',
    label: 'טמפ\' שמן',
    unit: '°C',
    group: 'engine',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['oiltemp[celsius]', 'oiltemp', 'oiltemperature'],
  },
  {
    id: 'oilPressure',
    label: 'לחץ שמן',
    unit: 'kPa',
    group: 'engine',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['oilpressure[kilopascal]', 'oilpressure'],
  },
  {
    id: 'injectionPulseWidth',
    label: 'רוחב פולס הזרקה',
    unit: 'ms',
    group: 'engine',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['injectionpw[millisecond]', 'injectionpw', 'injectionpulsewidth'],
  },
  {
    id: 'ecuFuelTemp',
    label: 'טמפ\' דלק ECU',
    unit: '°C',
    group: 'engine',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['ecufueltemp[celsius]', 'ecufueltemp'],
  },

  // ---- fuel system ---------------------------------------------------------
  {
    id: 'fuelFlow',
    label: 'ספיקת דלק',
    unit: 'L/min',
    group: 'fuel',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['fuelconsumption[litresperminute]', 'fuelconsumption', 'fuelflow'],
  },
  {
    id: 'fuelPressure',
    label: 'לחץ דלק',
    unit: 'kPa',
    group: 'fuel',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['fuelpressure[kilopascal]', 'fuelpressure'],
  },
  {
    id: 'fuelUsedTotal',
    label: 'סה"כ דלק שנצרך',
    unit: 'L',
    group: 'fuel',
    dataType: 'numeric',
    required: false,
    storage: 'Float64',
    core: true,
    synonyms: ['totalfuelconsumption[litre]', 'totalfuelconsumption', 'fuelusedtotal'],
    description: 'מונה מצטבר — Float64 כדי לא לאבד רזולוציה לאורך גיחה ארוכה.',
  },
  {
    id: 'fuelMass',
    label: 'מסת דלק',
    unit: 'kg',
    group: 'fuel',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['votedfuelmass[kilogram]', 'votedfuelmass', 'fuelmass'],
  },
  {
    id: 'tankPumpVoltage',
    label: 'מתח משאבת מכל',
    unit: 'V',
    group: 'fuel',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['fuelpumpspowerstatus.bus12vtankpump[volt]', 'bus12vtankpump', 'tankpumpvoltage'],
  },
  {
    id: 'feedPumpVoltage',
    label: 'מתח משאבת הזנה',
    unit: 'V',
    group: 'fuel',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['fuelpumpspowerstatus.bus24vfeedpumprevbc[volt]', 'bus24vfeedpumprevbc', 'feedpumpvoltage'],
  },
  {
    id: 'tankPumpCurrent',
    label: 'זרם משאבת מכל',
    unit: 'A',
    group: 'fuel',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['fuelpumpspowerstatus.tankpumpcurrent[ampere]', 'tankpumpcurrent'],
  },
  {
    id: 'feedPumpCurrent',
    label: 'זרם משאבת הזנה',
    unit: 'A',
    group: 'fuel',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['fuelpumpspowerstatus.feedpumpcurrentrevbc[ampere]', 'feedpumpcurrentrevbc', 'feedpumpcurrent'],
  },
  {
    id: 'highPressurePumpCurrent',
    label: 'זרם משאבת לחץ גבוה',
    unit: 'A',
    group: 'fuel',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: [
      'fuelpumpspowerstatus.fuelhighpressurepumpcurrentrevd[ampere]',
      'fuelhighpressurepumpcurrentrevd', 'highpressurepumpcurrent',
    ],
  },
  {
    id: 'lowPressurePumpCurrent',
    label: 'זרם משאבת לחץ נמוך',
    unit: 'A',
    group: 'fuel',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: [
      'fuelpumpspowerstatus.fuellowpressurepumpcurrentrevd[ampere]',
      'fuellowpressurepumpcurrentrevd', 'lowpressurepumpcurrent',
    ],
  },

  // ---- electrical ----------------------------------------------------------
  {
    id: 'busVoltage',
    label: 'מתח מטוס',
    unit: 'V',
    group: 'electrical',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['powersensorsstatus.regulatorvoltage[volt]', 'regulatorvoltage', 'busvoltage', 'batteryvoltage'],
  },
  {
    id: 'busCurrent',
    label: 'זרם מטוס',
    unit: 'A',
    group: 'electrical',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['powersensorsstatus.regulatorcurrent[ampere]', 'regulatorcurrent', 'buscurrent'],
  },
  {
    id: 'ignitionBusVoltage',
    label: 'מתח מצת',
    unit: 'V',
    group: 'electrical',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['ecustatus.bus8vignitionrevbc[volt]', 'bus8vignitionrevbc', 'ignitionbusvoltage'],
  },
  {
    id: 'ignition1Current',
    label: 'זרם מצת 1',
    unit: 'A',
    group: 'electrical',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['ecustatus.ignition1current[ampere]', 'ignition1current'],
  },
  {
    id: 'ignition2Current',
    label: 'זרם מצת 2',
    unit: 'A',
    group: 'electrical',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['ecustatus.ignition2current[ampere]', 'ignition2current'],
  },

  // ---- mass & balance ------------------------------------------------------
  {
    id: 'uavMass',
    label: 'משקל כלי',
    unit: 'kg',
    group: 'massBalance',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['uavmass[kilogram]', 'uavmass', 'aircraftmass', 'grossweight'],
  },
  {
    id: 'centreOfGravity',
    label: 'מרכז כובד',
    unit: 'm',
    group: 'massBalance',
    dataType: 'numeric',
    required: false,
    storage: 'Float32',
    core: true,
    synonyms: ['xcg[meters]', 'xcg', 'centreofgravity', 'centerofgravity', 'cg'],
  },
];

/** Multiplier for each conversion. Applied once, at import. */
export const CONVERSION_FACTOR: Record<SahronConversion, number> = {
  radToDeg: 180 / Math.PI,
  mToFt: 3.280839895013123,
  msToKnots: 1.9438444924406046,
};

export function sahronRole(id: string): SahronRoleSpec | undefined {
  return SAHRON_ROLES.find((r) => r.id === id);
}

export function rolesInGroup(group: SahronRoleGroup): SahronRoleSpec[] {
  return SAHRON_ROLES.filter((r) => r.group === group);
}
