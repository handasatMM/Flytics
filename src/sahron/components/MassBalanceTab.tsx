import type { SahronFlightBundle } from '../lib/types';
import {
  RoleChart, RoleStatsTable, SectionTitle, StatTile, TileGrid, fmt,
} from './shared';

/**
 * Weight and balance.
 *
 * Nothing in Flytics covers this today, and the סהרון export is the first
 * source that carries both an aircraft mass and a centre-of-gravity position
 * sampled through the flight. The interesting quantity is how far the CG moved:
 * burning fuel shifts it, and an aircraft that starts inside its limits can
 * leave them on a long sortie without anything else looking wrong.
 *
 * Mass and CG get separate charts rather than two y-axes on one. They are
 * kilograms and metres — putting them on a shared plot with two scales would
 * invite reading a crossing or a divergence between them as meaningful, when
 * the shapes are only as comparable as the arbitrary scaling makes them look.
 */

export function MassBalanceTab({ flight }: { flight: SahronFlightBundle }) {
  const { massBalance, groups, seriesByRole } = flight.sahron;
  const stats = groups.find((g) => g.group === 'massBalance')?.stats ?? [];
  const timeSec = flight.raw.timeSec;

  if (!massBalance) {
    return (
      <div className="debrief-tab-placeholder">
        נדרשות עמודות משקל כלי ומרכז כובד כדי להציג משקל ומאזן
      </div>
    );
  }

  return (
    <div>
      <SectionTitle hint="שריפת דלק מזיזה את מרכז הכובד — גיחה ארוכה יכולה לצאת מהתחום בלי שדבר אחר ייראה חריג">
        משקל ומאזן
      </SectionTitle>
      <TileGrid columns={3}>
        <StatTile label="משקל בתחילת הגיחה" value={`${fmt(massBalance.massStartKg)} kg`} />
        <StatTile label="משקל בסיום" value={`${fmt(massBalance.massEndKg)} kg`} />
        <StatTile
          label="ירידת משקל"
          value={`${fmt(massBalance.massDropKg)} kg`}
          hint="בעיקר דלק שנשרף"
        />
      </TileGrid>
      <TileGrid columns={3}>
        <StatTile label="מרכז כובד בהתחלה" value={`${fmt(massBalance.cgStartM, 3)} m`} />
        <StatTile label="מרכז כובד בסיום" value={`${fmt(massBalance.cgEndM, 3)} m`} />
        <StatTile
          label="תזוזת מרכז הכובד"
          value={`${fmt(massBalance.cgTravelM, 3)} m`}
          hint={`בין ${fmt(massBalance.cgMinM, 3)} ל-${fmt(massBalance.cgMaxM, 3)} m`}
        />
      </TileGrid>

      <SectionTitle>משקל הכלי</SectionTitle>
      <RoleChart roleIds={['uavMass']} seriesByRole={seriesByRole} timeSec={timeSec} height={160} />

      <SectionTitle>מרכז כובד</SectionTitle>
      <RoleChart roleIds={['centreOfGravity']} seriesByRole={seriesByRole} timeSec={timeSec} height={160} />

      <SectionTitle>מדדים</SectionTitle>
      <RoleStatsTable stats={stats} />
    </div>
  );
}
