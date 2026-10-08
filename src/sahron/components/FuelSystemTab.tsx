import type { SahronFlightBundle } from '../lib/types';
import {
  RoleChart, RoleStatsTable, SectionTitle, StatTile, TileGrid, fmt,
} from './shared';

/**
 * The fuel system.
 *
 * The export carries three readings of the same quantity: a cumulative litres
 * counter, an instantaneous litres-per-minute flow, and a measured fuel mass.
 * Two of them — the counter and the mass — need no clock, so they are shown
 * side by side and can still contradict each other, which is the useful thing
 * here.
 *
 * The third cannot be turned into litres on this platform: integrating a
 * per-minute flow needs elapsed seconds, and סהרון is keyed by row position
 * because its GPS clock stamps about ten rows with the same second (see
 * xAxisMode.ts). The flow is therefore shown as what it is — a reading, and
 * its own mean — rather than converted into a total that would look
 * comparable with the counter while being out by whatever the sample rate is.
 */

export function FuelSystemTab({ flight }: { flight: SahronFlightBundle }) {
  const { fuelBudget, groups, seriesByRole } = flight.sahron;
  const fuelStats = groups.find((g) => g.group === 'fuel')?.stats ?? [];
  const timeSec = flight.raw.timeSec;

  const { usedFromCounterL } = fuelBudget;

  return (
    <div>
      <SectionTitle hint="שני מקורות בלתי-תלויים לאותה כמות. אי-התאמה ביניהם מצביעה על חיישן שגוי. אינטגרל הספיקה אינו מחושב — הוא דורש זמן שחלף, והמודול מתוייק לפי מספר שורה">
        מאזן דלק
      </SectionTitle>
      <TileGrid columns={2}>
        <StatTile
          label="נצרך לפי המונה"
          value={`${fmt(usedFromCounterL, 2)} L`}
          hint="מונה מצטבר במקור"
        />
        <StatTile
          label="ירידת מסת הדלק"
          value={`${fmt(fuelBudget.massDropKg, 2)} kg`}
          hint="נמדד בנפרד מהמונה — עדות שנייה ובלתי-תלויה"
        />
      </TileGrid>
      <TileGrid columns={2}>
        <StatTile
          label="ספיקה ממוצעת"
          value={`${fmt(fuelBudget.meanFlowLPerMin, 3)} L/min`}
          hint="ממוצע הקריאה עצמה — לא נגזר מזמן"
        />
      </TileGrid>

      <SectionTitle>מסת דלק וספיקה</SectionTitle>
      <RoleChart roleIds={['fuelMass']} seriesByRole={seriesByRole} timeSec={timeSec} height={150} />
      <RoleChart roleIds={['fuelFlow']} seriesByRole={seriesByRole} timeSec={timeSec} height={150} />

      <SectionTitle>לחץ דלק</SectionTitle>
      <RoleChart roleIds={['fuelPressure']} seriesByRole={seriesByRole} timeSec={timeSec} height={150} />

      <SectionTitle hint="זרמי המשאבות על ציר אחד — משאבה שנשחקת נראית כסטייה מהשאר">
        משאבות
      </SectionTitle>
      <RoleChart
        roleIds={['tankPumpCurrent', 'feedPumpCurrent', 'highPressurePumpCurrent', 'lowPressurePumpCurrent']}
        seriesByRole={seriesByRole}
        timeSec={timeSec}
        height={200}
      />
      <RoleChart
        roleIds={['tankPumpVoltage', 'feedPumpVoltage']}
        seriesByRole={seriesByRole}
        timeSec={timeSec}
        height={170}
      />

      <SectionTitle>כל מדדי מערכת הדלק</SectionTitle>
      <RoleStatsTable stats={fuelStats} />
    </div>
  );
}
