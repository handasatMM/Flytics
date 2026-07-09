import { useState } from 'react';
import { useAircraftStore } from '../../features/aircraft/store';
import { useLiveSample } from '../../features/simulation/useLiveSample';
import { TelemetryGrid } from './TelemetryGrid';
import { Aircraft3DPreview } from '../three/Aircraft3DPreview';
import { ChartsPanel } from '../charts/ChartsPanel';
import { RollImpactChart } from '../charts/RollImpactChart';
import { TurnCorrelationChart } from '../charts/TurnCorrelationChart';
import { RateRibbonChart } from '../charts/RateRibbonChart';
import { ElevationVsEsNoChart } from '../charts/ElevationVsEsNoChart';
import { ExtrasChart } from '../charts/ExtrasChart';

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
          <div className="dialog-tabs">
            <TabBtn active={tab === 'pose'} onClick={() => setTab('pose')}>3D Pose</TabBtn>
            <TabBtn active={tab === 'telemetry'} onClick={() => setTab('telemetry')}>Telemetry</TabBtn>
            <TabBtn active={tab === 'charts'} onClick={() => setTab('charts')}>Charts</TabBtn>
            <TabBtn active={tab === 'correlations'} onClick={() => setTab('correlations')}>Correlations</TabBtn>
            <TabBtn active={tab === 'extras'} onClick={() => setTab('extras')}>
              Extras{Object.keys(focused.raw.extras).length > 0 ? ` (${Object.keys(focused.raw.extras).length})` : ''}
            </TabBtn>
          </div>

          <div className="dialog-body">
            {tab === 'pose' && (
              <div className="tab-pose">
                <Aircraft3DPreview aircraftId={focusId} />
                <TelemetryGrid sample={sample} />
              </div>
            )}

            {tab === 'telemetry' && (
              <TelemetryGrid sample={sample} />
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
