import type { SahronFlightBundle } from '../lib/types';
import {
  RoleChart, RoleStatsTable, SectionTitle, StatTile, TileGrid, fmt,
} from './shared';

/**
 * The fuel system.
 *
 * The export carries three independent witnesses to the same quantity: a
 * cumulative litres counter, an instantaneous litres-per-minute flow, and a
 * measured fuel mass. Showing whichever one is read first would hide the most
 * useful thing here — whether they agree. A counter and an integrated flow
 * that disagree by more than measurement noise means one of the two sensors is
 * wrong, and that is worth knowing before anyone plans against either.
 */

/**
 * How far the two litre figures may differ before the tab flags it, as a
 * fraction of the larger. Trapezoid integration of a sampled flow will never
 * reproduce a counter exactly, so a few percent is expected; a tenth is not.
 */
const FUEL_AGREEMENT_TOLERANCE = 0.1;

export function FuelSystemTab({ flight }: { flight: SahronFlightBundle }) {
  const { fuelBudget, groups, seriesByRole } = flight.sahron;
  const fuelStats = groups.find((g) => g.group === 'fuel')?.stats ?? [];
  const timeSec = flight.raw.timeSec;

  const { usedFromCounterL, usedFromFlowL, discrepancyL } = fuelBudget;
  const comparable = usedFromCounterL !== null && usedFromFlowL !== null && discrepancyL !== null;
  const largest = comparable ? Math.max(Math.abs(usedFromCounterL), Math.abs(usedFromFlowL)) : 0;
  const disagrees = comparable && largest > 0
    && Math.abs(discrepancyL) / largest > FUEL_AGREEMENT_TOLERANCE;

  return (
    <div>
      <SectionTitle hint="שלושה מקורות בלתי-תלויים לאותה כמות. אי-התאמה ביניהם מצביעה על חיישן שגוי">
        מאזן דלק
      </SectionTitle>
      <TileGrid columns={2}>
        <StatTile
          label="נצרך לפי המונה"
          value={`${fmt(usedFromCounterL, 2)} L`}
          hint="מונה מצטבר במקור"
        />
        <StatTile
          label="נצרך לפי אינטגרל הספיקה"
          value={`${fmt(usedFromFlowL, 2)} L`}
          hint="מחושב מקריאת הספיקה"
          warn={disagrees}
        />
      </TileGrid>
      <TileGrid columns={2}>
        <StatTile
          label="פער בין המקורות"
          value={comparable ? `${fmt(discrepancyL, 2)} L` : '—'}
          hint={disagrees ? 'פער גדול מהצפוי — כדאי לבדוק את החיישנים' : 'בתחום הצפוי'}
          warn={disagrees}
        />
        <StatTile
          label="ירידת מסת הדלק"
          value={`${fmt(fuelBudget.massDropKg, 2)} kg`}
          hint="עד לשקילה — עדות שלישית ובלתי-תלויה"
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
