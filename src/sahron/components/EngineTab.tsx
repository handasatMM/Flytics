import type { SahronFlightBundle } from '../lib/types';
import { sahronRole } from '../lib/schema/roles';
import {
  RoleChart, RoleStatsTable, SectionTitle, StatTile, TileGrid, fmt, fmtInt,
} from './shared';

/**
 * Engine health.
 *
 * שובל has no equivalent of this tab because it has no equivalent columns: a
 * piston engine with three instrumented cylinders, oil, intake air and the ECU.
 *
 * The headline is cylinder balance rather than any absolute temperature,
 * because that is the number that carries early warning. Three cylinders can
 * all sit comfortably inside their limits while one of them drifts steadily
 * away from the other two, and it is the drift — not the absolute value — that
 * says something is developing.
 */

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

export function EngineTab({ flight }: { flight: SahronFlightBundle }) {
  const { cylinders, groups, seriesByRole } = flight.sahron;
  const engineStats = groups.find((g) => g.group === 'engine')?.stats ?? [];
  const timeSec = flight.raw.timeSec;

  const thinlySampled = cylinders !== null && cylinders.samples < SPREAD_MIN_SAMPLES;
  const watch = cylinders !== null && cylinders.meanSpreadC >= SPREAD_WATCH_C && !thinlySampled;

  return (
    <div>
      {cylinders ? (
        <>
          <SectionTitle hint="פער קבוע בין צילינדרים הוא הסימן המקדים לתקלה מתפתחת — גם כשכל הטמפרטורות בתחום">
            איזון צילינדרים
          </SectionTitle>
          <TileGrid columns={3}>
            <StatTile
              label="פער ממוצע"
              value={`${fmt(cylinders.meanSpreadC)} °C`}
              hint={thinlySampled
                ? `מבוסס על ${fmtInt(cylinders.samples)} דגימות בלבד`
                : `מבוסס על ${fmtInt(cylinders.samples)} דגימות`}
              warn={watch}
            />
            <StatTile label="פער מקסימלי" value={`${fmt(cylinders.maxSpreadC)} °C`} />
            <StatTile
              label="הצילינדר החם"
              value={sahronRole(cylinders.hottestRoleId)?.label.replace('טמפ\' ראש צילינדר ', 'מס\' ') ?? '—'}
              hint="הגבוה בממוצע"
            />
          </TileGrid>

          <SectionTitle>טמפרטורת ראשי הצילינדרים</SectionTitle>
          <RoleChart roleIds={['cht1', 'cht2', 'cht3']} seriesByRole={seriesByRole} timeSec={timeSec} />
        </>
      ) : (
        <div className="debrief-tab-placeholder">
          נדרשות שתי עמודות CHT לפחות כדי לחשב איזון צילינדרים
        </div>
      )}

      <SectionTitle hint="סל״ד מול מצערת — פער בתגובה נראה כאן">הספק</SectionTitle>
      <RoleChart roleIds={['rpm']} seriesByRole={seriesByRole} timeSec={timeSec} height={150} />
      <RoleChart roleIds={['throttle']} seriesByRole={seriesByRole} timeSec={timeSec} height={150} />

      <SectionTitle>שמן</SectionTitle>
      <RoleChart roleIds={['oilTemp']} seriesByRole={seriesByRole} timeSec={timeSec} height={150} />
      <RoleChart roleIds={['oilPressure']} seriesByRole={seriesByRole} timeSec={timeSec} height={150} />

      <SectionTitle>כל מדדי המנוע</SectionTitle>
      <RoleStatsTable stats={engineStats} />
    </div>
  );
}
