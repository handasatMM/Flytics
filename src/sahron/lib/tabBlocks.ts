import type { RoleStat, SahronFlightBundle } from './types';
import { sahronRole } from './schema/roles';
import { fmt, fmtInt, fmtRows } from './format';

/**
 * What each סהרון tab shows, as data.
 *
 * The tabs and the PDF report both render from these descriptions, so the
 * report cannot drift from the screen: a tile added here appears in both, with
 * the same label, value and wording. The tab components are only a renderer
 * (see TabBlocks.tsx), and so is the report builder (see report.ts).
 */
export type Tile = { label: string; value: string; hint?: string; warn?: boolean };

export type TabBlock =
  | { kind: 'section'; title: string; hint?: string }
  | { kind: 'tiles'; columns: number; tiles: Tile[] }
  /** Roles sharing one value axis — see RoleChart for why only same-unit roles
   * are ever grouped. */
  | { kind: 'chart'; roleIds: string[]; height: number }
  | { kind: 'roleStats'; stats: RoleStat[] }
  | { kind: 'placeholder'; text: string };

/** Report chapters that are סהרון tabs of their own (overview, event log and
 * the personal dashboard are shared with every platform). */
export type SahronTabId = 'engine' | 'fuelsystem' | 'airdata' | 'massbalance';

export const SAHRON_TAB_LABELS: Record<SahronTabId, string> = {
  engine: 'מנוע',
  fuelsystem: 'מערכת דלק',
  airdata: 'אוויר ורוח',
  massbalance: 'משקל ומאזן',
};

const section = (title: string, hint?: string): TabBlock => ({ kind: 'section', title, hint });
const tiles = (columns: number, list: Tile[]): TabBlock => ({ kind: 'tiles', columns, tiles: list });
const chart = (roleIds: string[], height = 150): TabBlock => ({ kind: 'chart', roleIds, height });
const statsOf = (flight: SahronFlightBundle, group: string): RoleStat[] =>
  flight.sahron.groups.find((g) => g.group === group)?.stats ?? [];

// ---------------------------------------------------------------- engine ---

/**
 * Spread thresholds, in °C. A healthy multi-cylinder engine holds its
 * cylinders within a few degrees of each other; a persistent gap of this size
 * is the point at which it is worth a look rather than a shrug.
 *
 * These are a starting point for reading the chart, not a limit from the
 * aircraft's manual — an actual limit belongs in the admin thresholds screen,
 * where it becomes an exceedance event with the operator's own number on it.
 */
const SPREAD_WATCH_C = 20;

/** Below this many measured instants the mean spread is too thinly sampled to
 * lean on, and the tab says so instead of presenting it as settled. */
const SPREAD_MIN_SAMPLES = 100;

/**
 * Engine health. The headline is cylinder balance rather than any absolute
 * temperature, because that is the number that carries early warning: three
 * cylinders can all sit inside their limits while one drifts away from the
 * other two, and it is the drift that says something is developing.
 */
function engineBlocks(flight: SahronFlightBundle): TabBlock[] {
  const { cylinders } = flight.sahron;
  const blocks: TabBlock[] = [];

  if (cylinders) {
    const thinlySampled = cylinders.samples < SPREAD_MIN_SAMPLES;
    const watch = cylinders.meanSpreadC >= SPREAD_WATCH_C && !thinlySampled;
    blocks.push(
      section('איזון צילינדרים', 'פער קבוע בין צילינדרים הוא הסימן המקדים לתקלה מתפתחת — גם כשכל הטמפרטורות בתחום'),
      tiles(3, [
        {
          label: 'פער ממוצע',
          value: `${fmt(cylinders.meanSpreadC)} °C`,
          hint: thinlySampled
            ? `מבוסס על ${fmtInt(cylinders.samples)} דגימות בלבד`
            : `מבוסס על ${fmtInt(cylinders.samples)} דגימות`,
          warn: watch,
        },
        { label: 'פער מקסימלי', value: `${fmt(cylinders.maxSpreadC)} °C` },
        {
          label: 'הצילינדר החם',
          value: sahronRole(cylinders.hottestRoleId)?.label.replace('טמפ\' ראש צילינדר ', 'מס\' ') ?? '—',
          hint: 'הגבוה בממוצע',
        },
      ]),
      section('טמפרטורת ראשי הצילינדרים'),
      chart(['cht1', 'cht2', 'cht3'], 180),
    );
  } else {
    blocks.push({ kind: 'placeholder', text: 'נדרשות שתי עמודות CHT לפחות כדי לחשב איזון צילינדרים' });
  }

  blocks.push(
    section('הספק', 'סל״ד מול מצערת — פער בתגובה נראה כאן'),
    chart(['rpm']),
    chart(['throttle']),
    section('שמן'),
    chart(['oilTemp']),
    chart(['oilPressure']),
    section('כל מדדי המנוע'),
    { kind: 'roleStats', stats: statsOf(flight, 'engine') },
  );
  return blocks;
}

// ------------------------------------------------------------------ fuel ---

/** Fuel. Two independent sources for the same quantity — the cumulative
 * counter and the measured fuel mass — so a disagreement points at a sensor. */
function fuelBlocks(flight: SahronFlightBundle): TabBlock[] {
  const { fuelBudget } = flight.sahron;
  return [
    section(
      'מאזן דלק',
      'שני מקורות בלתי-תלויים לאותה כמות. אי-התאמה ביניהם מצביעה על חיישן שגוי. אינטגרל הספיקה אינו מחושב — הוא דורש זמן שחלף, והמודול מתוייק לפי מספר שורה',
    ),
    tiles(2, [
      { label: 'נצרך לפי המונה', value: `${fmt(fuelBudget.usedFromCounterL, 2)} L`, hint: 'מונה מצטבר במקור' },
      {
        label: 'ירידת מסת הדלק',
        value: `${fmt(fuelBudget.massDropKg, 2)} kg`,
        hint: 'נמדד בנפרד מהמונה — עדות שנייה ובלתי-תלויה',
      },
    ]),
    tiles(2, [
      {
        label: 'ספיקה ממוצעת',
        value: `${fmt(fuelBudget.meanFlowLPerMin, 3)} L/min`,
        hint: 'ממוצע הקריאה עצמה — לא נגזר מזמן',
      },
    ]),
    section('מסת דלק וספיקה'),
    chart(['fuelMass']),
    chart(['fuelFlow']),
    section('לחץ דלק'),
    chart(['fuelPressure']),
    section('משאבות', 'זרמי המשאבות על ציר אחד — משאבה שנשחקת נראית כסטייה מהשאר'),
    chart(['tankPumpCurrent', 'feedPumpCurrent', 'highPressurePumpCurrent', 'lowPressurePumpCurrent'], 200),
    chart(['tankPumpVoltage', 'feedPumpVoltage'], 170),
    section('כל מדדי מערכת הדלק'),
    { kind: 'roleStats', stats: statsOf(flight, 'fuel') },
  ];
}

// ------------------------------------------------------------------- air ---

function airBlocks(flight: SahronFlightBundle): TabBlock[] {
  const { wind, verticalProfile } = flight.sahron;
  const totalRows = flight.stats.overview.rowCount;
  const blocks: TabBlock[] = [
    section('מהירויות', 'מהירות מדודה, אמת וקרקעית על ציר אחד — הפערים ביניהן הם הגובה והרוח'),
    chart(['ias', 'tas', 'groundSpeed'], 200),
  ];

  if (wind) {
    // A headwind on the way out is a tailwind on the way back, so a mean near
    // zero over a whole sortie is the expected result rather than a null one —
    // the extremes are what carry information.
    const meanHeadwind = wind.meanHeadwindKt ?? null;
    blocks.push(
      section('רוח', 'מרכיב הרוח לאורך הציר — חיובי כשהרוח בפנים'),
      tiles(3, [
        { label: 'רוח ממוצעת', value: `${fmt(wind.meanWindKt)} kt` },
        { label: 'רוח מקסימלית', value: `${fmt(wind.maxWindKt)} kt` },
        {
          label: 'רוח נגדית ממוצעת',
          value: meanHeadwind !== null ? `${fmt(meanHeadwind)} kt` : '—',
          hint: meanHeadwind === null ? 'נדרשות עמודות כיוון רוח וכיוון טיסה' : undefined,
        },
      ]),
      tiles(3, [
        { label: 'שיא רוח נגדית', value: wind.maxHeadwindKt !== null ? `${fmt(wind.maxHeadwindKt)} kt` : '—' },
        { label: 'שיא רוח גבית', value: wind.maxTailwindKt !== null ? `${fmt(wind.maxTailwindKt)} kt` : '—' },
        {
          label: 'אמת מול קרקעית',
          value: wind.meanTasKt !== null && wind.meanGroundSpeedKt !== null
            ? `${fmt(wind.meanTasKt)} / ${fmt(wind.meanGroundSpeedKt)} kt`
            : '—',
          hint: 'ההפרש אמור להתאים לרוח הנגדית',
        },
      ]),
      chart(['windSpeed']),
    );
  }

  if (verticalProfile) {
    // The phase lengths are row counts (the profile is built on the row axis),
    // so they are shown as rows and as a share of the sortie — not as a clock.
    blocks.push(
      section('פרופיל אנכי', 'נגזר מקצב הנסיקה הברומטרי, אחרי החלקה'),
      tiles(3, [
        { label: 'נסיקה', value: fmtRows(verticalProfile.climbSec, totalRows) },
        { label: 'טיסה אופקית', value: fmtRows(verticalProfile.cruiseSec, totalRows) },
        { label: 'נחיתה', value: fmtRows(verticalProfile.descentSec, totalRows) },
      ]),
      tiles(2, [
        { label: 'שיא קצב נסיקה', value: `${fmt(verticalProfile.maxClimbRateFtMin, 0)} ft/min` },
        { label: 'שיא קצב נחיתה', value: `${fmt(verticalProfile.maxDescentRateFtMin, 0)} ft/min` },
      ]),
      chart(['climbRate']),
    );
  }

  blocks.push(
    section('מצב הכלי'),
    chart(['roll', 'pitch'], 170),
    section('מדדי אוויר'),
    { kind: 'roleStats', stats: statsOf(flight, 'airdata') },
    section('מדדי מצב'),
    { kind: 'roleStats', stats: statsOf(flight, 'attitude') },
  );
  return blocks;
}

// ------------------------------------------------------------------ mass ---

function massBlocks(flight: SahronFlightBundle): TabBlock[] {
  const { massBalance } = flight.sahron;
  if (!massBalance) {
    return [{ kind: 'placeholder', text: 'נדרשות עמודות משקל כלי ומרכז כובד כדי להציג משקל ומאזן' }];
  }
  return [
    section('משקל ומאזן', 'שריפת דלק מזיזה את מרכז הכובד — גיחה ארוכה יכולה לצאת מהתחום בלי שדבר אחר ייראה חריג'),
    tiles(3, [
      { label: 'משקל בתחילת הגיחה', value: `${fmt(massBalance.massStartKg)} kg` },
      { label: 'משקל בסיום', value: `${fmt(massBalance.massEndKg)} kg` },
      { label: 'ירידת משקל', value: `${fmt(massBalance.massDropKg)} kg`, hint: 'בעיקר דלק שנשרף' },
    ]),
    tiles(3, [
      { label: 'מרכז כובד בהתחלה', value: `${fmt(massBalance.cgStartM, 3)} m` },
      { label: 'מרכז כובד בסיום', value: `${fmt(massBalance.cgEndM, 3)} m` },
      {
        label: 'תזוזת מרכז הכובד',
        value: `${fmt(massBalance.cgTravelM, 3)} m`,
        hint: `בין ${fmt(massBalance.cgMinM, 3)} ל-${fmt(massBalance.cgMaxM, 3)} m`,
      },
    ]),
    section('משקל הכלי'),
    chart(['uavMass'], 160),
    section('מרכז כובד'),
    chart(['centreOfGravity'], 160),
    section('מדדים'),
    { kind: 'roleStats', stats: statsOf(flight, 'massBalance') },
  ];
}

export function sahronTabBlocks(tab: SahronTabId, flight: SahronFlightBundle): TabBlock[] {
  switch (tab) {
    case 'engine': return engineBlocks(flight);
    case 'fuelsystem': return fuelBlocks(flight);
    case 'airdata': return airBlocks(flight);
    case 'massbalance': return massBlocks(flight);
  }
}
