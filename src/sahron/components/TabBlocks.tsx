import type { SahronFlightBundle } from '../lib/types';
import { sahronTabBlocks, type SahronTabId } from '../lib/tabBlocks';
import { RoleChart, RoleStatsTable, SectionTitle, StatTile, TileGrid } from './shared';

/**
 * Renders one סהרון tab from its description in lib/tabBlocks.ts.
 *
 * The content lives there, not here, because the PDF report renders the very
 * same description — so the printed chapter and the tab cannot disagree.
 */
export function SahronTab({ tab, flight }: { tab: SahronTabId; flight: SahronFlightBundle }) {
  const { seriesByRole } = flight.sahron;
  const timeSec = flight.raw.timeSec;
  return (
    <div>
      {sahronTabBlocks(tab, flight).map((block, i) => {
        switch (block.kind) {
          case 'section':
            return <SectionTitle key={i} hint={block.hint}>{block.title}</SectionTitle>;
          case 'tiles':
            return (
              <TileGrid key={i} columns={block.columns}>
                {block.tiles.map((t) => <StatTile key={t.label} {...t} />)}
              </TileGrid>
            );
          case 'chart':
            return (
              <RoleChart
                key={i} roleIds={block.roleIds} seriesByRole={seriesByRole} timeSec={timeSec} height={block.height}
              />
            );
          case 'roleStats':
            return <RoleStatsTable key={i} stats={block.stats} />;
          case 'placeholder':
            return <div key={i} className="debrief-tab-placeholder">{block.text}</div>;
        }
      })}
    </div>
  );
}
