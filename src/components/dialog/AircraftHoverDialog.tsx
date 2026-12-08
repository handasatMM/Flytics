import { useMemo, useState } from 'react';
import { useAircraftStore } from '../../features/aircraft/store';
import { roleColumnNamesOf } from '../../lib/analysis/fields';
import { useLiveSample } from '../../features/simulation/useLiveSample';
import { TelemetryGrid } from './TelemetryGrid';
import { Aircraft3DPreview } from '../three/Aircraft3DPreview';
import { ChartsPanel } from '../charts/ChartsPanel';
import { RollImpactChart } from '../charts/RollImpactChart';
import { TurnCorrelationChart } from '../charts/TurnCorrelationChart';
import { RateRibbonChart } from '../charts/RateRibbonChart';
import { ElevationVsEsNoChart } from '../charts/ElevationVsEsNoChart';
import { ExtrasChart } from '../charts/ExtrasChart';
import { formatTimestamp } from '../../lib/geo/time';
import { platformMainChartColumns } from '../../lib/satcomColumnNames';


type Tab = 'pose' | 'telemetry' | 'charts' | 'correlations' | 'extras';

export function AircraftHoverDialog() {
  const selectedId = useAircraftStore((s) => s.selectedId);
  const hoveredId = useAircraftStore((s) => s.hoveredId);
  const pinned = useAircraftStore((s) => s.dialogPinned);
  const collapsed = useAircraftStore((s) => s.dialogCollapsed);
  const setPinned = useAircraftStore((s) => s.setDialogPinned);
  const aircraft = useAircraftStore((s) => s.aircraft);

  // Focus priority: hover wins over selection when the dialog is not pinned;
  // once pinned (via click), it stays on the selected aircraft.
  const focusId = pinned ? selectedId : (hoveredId ?? selectedId);
  const focused = focusId ? aircraft[focusId] : null;
  // Telemetry rows are labelled with this file's own column names.
  // Extras drawn among the main graphs on this platform are not counted here.
  const extrasCount = focused
    ? Object.keys(focused.raw.extras).filter((c) => !platformMainChartColumns().some((m) => m.column === c)).length
    : 0;
  const columnNames = useMemo(() => (focused ? roleColumnNamesOf([focused]) : undefined), [focused]);

  const [tab, setTab] = useState<Tab>('telemetry');
  const sample = useLiveSample(focusId);

  if (!focused) return null;

  return (
    <div className={`dialog ${pinned ? 'pinned' : ''} ${collapsed ? 'collapsed' : ''}`}>
      <div
        className="dialog-header"
        style={{ borderColor: focused.color }}
        title={collapsed && pinned ? 'Click this aircraft on the map to expand' : undefined}
      >
        <span className="dot" style={{ background: focused.color }} />
        <span className="title">{focused.label}</span>
        <span className="meta">{focused.meta.rowCount.toLocaleString()} rows · {focused.meta.durationSec.toFixed(0)}s</span>
        <div className="spacer" />
        <button
          className={`pin ${pinned ? 'on' : ''}`}
          onClick={() => setPinned(!pinned)}
          title={pinned ? 'Unpin dialog' : 'Pin dialog'}
        >
          {pinned ? '📌' : '📍'}
        </button>
      </div>

      {!collapsed && (
        <>
          <AircraftSpanRow
            t0={focused.raw.timeSec[0]}
            t1={focused.raw.timeSec[focused.raw.timeSec.length - 1]}
            inRange={sample?.inRange ?? true}
          />

          <div className="dialog-tabs">
            <TabBtn active={tab === 'pose'} onClick={() => setTab('pose')}>3D Pose</TabBtn>
            <TabBtn active={tab === 'telemetry'} onClick={() => setTab('telemetry')}>Telemetry</TabBtn>
            <TabBtn active={tab === 'charts'} onClick={() => setTab('charts')}>Charts</TabBtn>
            <TabBtn active={tab === 'correlations'} onClick={() => setTab('correlations')}>Correlations</TabBtn>
            <TabBtn active={tab === 'extras'} onClick={() => setTab('extras')}>
              Extras{extrasCount > 0 ? ` (${extrasCount})` : ''}
            </TabBtn>
          </div>

          <div className="dialog-body">
            {tab === 'pose' && (
              <div className="tab-pose">
                <Aircraft3DPreview aircraftId={focusId} />
                <TelemetryGrid sample={sample} columnNames={columnNames} />
              </div>
            )}

            {tab === 'telemetry' && (
              <TelemetryGrid sample={sample} columnNames={columnNames} />
            )}

            {tab === 'charts' && (
              <>
                <ChartsPanel aircraft={focused} />
                <div className="chart-section" style={{ marginTop: 16 }}>
                  <div className="chart-section-header">Inbound data rate</div>
                  <RateRibbonChart aircraft={focused} />
                </div>
              </>
            )}

            {tab === 'correlations' && (
              <div className="tab-stack">
                <RollImpactChart aircraft={focused} />
                <TurnCorrelationChart aircraft={focused} />
                <ElevationVsEsNoChart aircraft={focused} />
              </div>
            )}

            {tab === 'extras' && (
              <div className="tab-stack">
                <ExtrasChart aircraft={focused} />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function TabBtn({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={`tab-btn ${active ? 'active' : ''}`} onClick={onClick}>{children}</button>
  );
}

/**
 * When this plane has data. Playback itself is the shared timeline in the
 * bottom bar — the same for every plane — so this only says where in it this
 * plane can be seen, and when the timeline is outside that.
 */
function AircraftSpanRow({ t0, t1, inRange }: { t0: number; t1: number; inRange: boolean }) {
  return (
    <div className="aircraft-window-row">
      <span className="aircraft-window-label">Data</span>
      <span className="aircraft-window-meta">{formatTimestamp(t0)} – {formatTimestamp(t1)}</span>
      {!inRange && <span className="tg-stale">לא בזמן הנוכחי</span>}
    </div>
  );
}
