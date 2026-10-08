import type { SahronFlightBundle } from '../lib/types';
import {
  RoleChart, RoleStatsTable, SectionTitle, StatTile, TileGrid, fmt, fmtDuration,
} from './shared';

/**
 * Air data and wind.
 *
 * Two things here that no other Flytics module can show. First, the three
 * speeds on one axis: indicated, true, and over the ground are all knots, so
 * they genuinely belong on a shared scale, and the gaps between them are the
 * reading — altitude opens IAS against TAS, and wind opens TAS against ground
 * speed. Second, the along-track wind component, which is what turns a wind
 * reading into something that explains the flight: 30 knots matters entirely
 * differently depending on whether the aircraft was flying into it.
 *
 * The climb/cruise/descent breakdown lives here rather than in the bundle's
 * `flightPhases`, whose labels are the generic "מצב טיסה 1/2/3" — correct for
 * שובל's reported flight modes, actively wrong as a name for a climb.
 */

export function AirDataTab({ flight }: { flight: SahronFlightBundle }) {
  const { wind, verticalProfile, groups, seriesByRole } = flight.sahron;
  const airStats = groups.find((g) => g.group === 'airdata')?.stats ?? [];
  const attitudeStats = groups.find((g) => g.group === 'attitude')?.stats ?? [];
  const timeSec = flight.raw.timeSec;

  // A headwind on the way out is a tailwind on the way back, so a mean near
  // zero over a whole sortie is the expected result rather than a null one —
  // the extremes are what carry information.
  const meanHeadwind = wind?.meanHeadwindKt ?? null;

  return (
    <div>
      <SectionTitle hint="מהירות מדודה, אמת וקרקעית על ציר אחד — הפערים ביניהן הם הגובה והרוח">
        מהירויות
      </SectionTitle>
      <RoleChart
        roleIds={['ias', 'tas', 'groundSpeed']}
        seriesByRole={seriesByRole}
        timeSec={timeSec}
        height={200}
      />

      {wind && (
        <>
          <SectionTitle hint="מרכיב הרוח לאורך הציר — חיובי כשהרוח בפנים">רוח</SectionTitle>
          <TileGrid columns={3}>
            <StatTile label="רוח ממוצעת" value={`${fmt(wind.meanWindKt)} kt`} />
            <StatTile label="רוח מקסימלית" value={`${fmt(wind.maxWindKt)} kt`} />
            <StatTile
              label="רוח נגדית ממוצעת"
              value={meanHeadwind !== null ? `${fmt(meanHeadwind)} kt` : '—'}
              hint={meanHeadwind === null ? 'נדרשות עמודות כיוון רוח וכיוון טיסה' : undefined}
            />
          </TileGrid>
          <TileGrid columns={3}>
            <StatTile label="שיא רוח נגדית" value={wind.maxHeadwindKt !== null ? `${fmt(wind.maxHeadwindKt)} kt` : '—'} />
            <StatTile label="שיא רוח גבית" value={wind.maxTailwindKt !== null ? `${fmt(wind.maxTailwindKt)} kt` : '—'} />
            <StatTile
              label="אמת מול קרקעית"
              value={wind.meanTasKt !== null && wind.meanGroundSpeedKt !== null
                ? `${fmt(wind.meanTasKt)} / ${fmt(wind.meanGroundSpeedKt)} kt`
                : '—'}
              hint="ההפרש אמור להתאים לרוח הנגדית"
            />
          </TileGrid>
          <RoleChart roleIds={['windSpeed']} seriesByRole={seriesByRole} timeSec={timeSec} height={150} />
        </>
      )}

      {verticalProfile && (
        <>
          <SectionTitle hint="נגזר מקצב הנסיקה הברומטרי, אחרי החלקה">פרופיל אנכי</SectionTitle>
          <TileGrid columns={3}>
            <StatTile label="נסיקה" value={fmtDuration(verticalProfile.climbSec)} />
            <StatTile label="טיסה אופקית" value={fmtDuration(verticalProfile.cruiseSec)} />
            <StatTile label="נחיתה" value={fmtDuration(verticalProfile.descentSec)} />
          </TileGrid>
          <TileGrid columns={2}>
            <StatTile
              label="שיא קצב נסיקה"
              value={`${fmt(verticalProfile.maxClimbRateFtMin, 0)} ft/min`}
            />
            <StatTile
              label="שיא קצב נחיתה"
              value={`${fmt(verticalProfile.maxDescentRateFtMin, 0)} ft/min`}
            />
          </TileGrid>
          <RoleChart roleIds={['climbRate']} seriesByRole={seriesByRole} timeSec={timeSec} height={150} />
        </>
      )}

      <SectionTitle>מצב הכלי</SectionTitle>
      <RoleChart roleIds={['roll', 'pitch']} seriesByRole={seriesByRole} timeSec={timeSec} height={170} />

      <SectionTitle>מדדי אוויר</SectionTitle>
      <RoleStatsTable stats={airStats} />

      <SectionTitle>מדדי מצב</SectionTitle>
      <RoleStatsTable stats={attitudeStats} />
    </div>
  );
}
