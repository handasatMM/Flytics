import { useAircraftStore } from '../aircraft/store';
import { useAnalysisStore } from '../analysis/store';
import { recomputeAllDerived } from './importer';
import { UploadPanel } from './UploadPanel';
import { AircraftLegend } from '../aircraft/AircraftLegend';

export function TopStrip() {
  const sat = useAircraftStore((s) => s.satellite);
  const setSat = useAircraftStore((s) => s.setSatellite);
  const altSrc = useAircraftStore((s) => s.altitudeSource);
  const setAltSrc = useAircraftStore((s) => s.setAltitudeSource);
  const aircraftCount = useAircraftStore((s) => s.order.length);
  const openAnalysis = useAnalysisStore((s) => s.setOpen);

  return (
    <div className="top-strip">
      <div className="brand">
        <img src="/top-logo.jpg" alt="" className="brand-logo-img" width={60} height={60} />
        <span className="brand-name">Flytics</span>
      </div>

      <UploadPanel />

      <div className="config-group" title="Communication link geometry for map line and 3D preview">
        <label>Link</label>
        <select
          value={sat.linkTarget}
          onChange={(e) => {
            const linkTarget = e.target.value as 'orbit' | 'ground';
            if (linkTarget === 'ground') {
              setSat({ linkTarget: 'ground', altitudeKm: 0 });
            } else {
              setSat({ linkTarget: 'orbit', altitudeKm: 35786 });
            }
            recomputeAllDerived();
          }}
        >
          <option value="orbit">Satellite (GEO)</option>
          <option value="ground">Ground site</option>
        </select>
      </div>

      {sat.linkTarget === 'orbit' ? (
        <>
          <div className="config-group" title="Geostationary slot longitude °E">
            <label>Sat lon°</label>
            <input
              type="number"
              step="0.1"
              value={sat.longitudeDeg}
              onChange={(e) => {
                setSat({ longitudeDeg: Number(e.target.value) });
                recomputeAllDerived();
              }}
            />
          </div>
          <div className="config-group" title="Altitude above Earth radius (~35786 km for GEO)">
            <label>Orbit km</label>
            <input
              type="number"
              step="100"
              value={sat.altitudeKm}
              onChange={(e) => {
                setSat({ altitudeKm: Number(e.target.value) });
                recomputeAllDerived();
              }}
            />
          </div>
        </>
      ) : (
        <>
          <div className="config-group" title="Ground station latitude °N">
            <label>Site lat°</label>
            <input
              type="number"
              step="0.01"
              value={sat.latitudeDeg}
              onChange={(e) => {
                setSat({ latitudeDeg: Number(e.target.value) });
                recomputeAllDerived();
              }}
            />
          </div>
          <div className="config-group" title="Ground station longitude °E">
            <label>Site lon°</label>
            <input
              type="number"
              step="0.01"
              value={sat.longitudeDeg}
              onChange={(e) => {
                setSat({ longitudeDeg: Number(e.target.value) });
                recomputeAllDerived();
              }}
            />
          </div>
          <div className="config-group" title="Ground station altitude AMSL (km)">
            <label>Site alt km</label>
            <input
              type="number"
              step="0.001"
              value={sat.altitudeKm}
              onChange={(e) => {
                setSat({ altitudeKm: Number(e.target.value) });
                recomputeAllDerived();
              }}
            />
          </div>
        </>
      )}

      <div className="config-group" title="Altitude source for 3D pose and geometry">
        <label>Alt src</label>
        <select
          value={altSrc}
          onChange={(e) => {
            setAltSrc(e.target.value as any);
            recomputeAllDerived();
          }}
        >
          <option value="auto">auto</option>
          <option value="gps">GPS</option>
          <option value="baro">Baro</option>
        </select>
      </div>

      <button
        className="analysis-btn"
        disabled={aircraftCount === 0}
        onClick={() => openAnalysis(true)}
        title={aircraftCount === 0 ? 'Load at least one file to analyze' : 'Open statistical analysis across all loaded files'}
      >
        <span className="analysis-btn-icon">📊</span>
        <span>Analysis</span>
      </button>

      <div className="spacer" />

      <AircraftLegend />

      <img src="/second-option.jpg" alt="" className="top-right-logo" />
    </div>
  );
}
