import { useEffect, useState } from 'react';
import { MapCanvas } from '../../components/map/MapCanvas';
import { fetchSatcomPlatforms, type SatcomPlatform } from '../../lib/satcomPlatforms';

type Props = {
  onBack?: () => void;
  /** Called once a platform is chosen and at least one file is dropped/picked. */
  onStart: (platform: SatcomPlatform, files: File[]) => void;
};

const ACCEPT = '.csv,.xlsx,.xls,.xlsm,.log,.txt';

/**
 * Satcom's entry screen — the same look as תחקור טיסה's flight search, but only
 * platform buttons and a file drop: no tail number and no dates, because
 * satcom reads whatever the dropped file contains.
 */
export function SatcomPlatformScreen({ onBack, onStart }: Props) {
  const [platforms, setPlatforms] = useState<SatcomPlatform[] | null>(null);
  const [selected, setSelected] = useState<SatcomPlatform | null>(null);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => { void fetchSatcomPlatforms().then(setPlatforms); }, []);

  const start = (files: FileList | null) => {
    if (!selected || !files || files.length === 0) return;
    onStart(selected, Array.from(files));
  };

  return (
    <div className="debrief-root" dir="rtl">
      <div className="debrief-topbar">
        {onBack && <button type="button" className="back-btn" onClick={onBack}>חזרה למסך הבחירה</button>}
        <div className="spacer" />
        <div className="brand">
          <img src="/top-logo.jpg" alt="" className="brand-logo-img" width={60} height={60} />
          <span className="brand-name">Flytics</span>
        </div>
      </div>

      <div className="debrief-map-area">
        <MapCanvas />

        <div className="debrief-search-column">
          <div className="debrief-search-panel">
            <div className="debrief-search-accent" />
            <div className="debrief-search-header">
              <span className="debrief-search-title">תקשורת לווין</span>
              <span className="debrief-search-subtitle">בחרו פלטפורמה וגררו קובץ CSV / Excel / לוג</span>
            </div>

            <div className="debrief-search-fields">
              <div>
                <span className="debrief-field-label">בחר פלטפורמה</span>
                <div className="debrief-platform-row satcom-platform-row">
                  {platforms === null && <span className="debrief-field-label">טוען…</span>}
                  {platforms?.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`debrief-platform-btn ${selected?.id === p.id ? 'active' : ''}`}
                      title={p.name}
                      onClick={() => setSelected(selected?.id === p.id ? null : p)}
                    >
                      <SatelliteIcon />
                      <span className="debrief-platform-btn-label">{p.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {selected && (
                <div>
                  <span className="debrief-field-label">קובץ נתונים</span>
                  <label
                    className={`debrief-csv-upload satcom-drop ${dragOver ? 'drag-over' : ''}`}
                    onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => { e.preventDefault(); setDragOver(false); start(e.dataTransfer.files); }}
                  >
                    <input
                      type="file"
                      accept={ACCEPT}
                      multiple
                      style={{ display: 'none' }}
                      onChange={(e) => { start(e.target.files); e.target.value = ''; }}
                    />
                    <span>גררו לכאן קובץ CSV / Excel / לוג, או לחצו לבחירה</span>
                    {selected.format === 'multiTail' && (
                      <span className="debrief-field-label">
                        כל מזהה Terminal_Long_ID בקובץ יוצג כמטוס נפרד, בצבע משלו
                      </span>
                    )}
                  </label>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function SatelliteIcon() {
  return (
    <svg className="debrief-platform-btn-img" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M13 7 9 3 5 7l4 4" />
      <path d="m17 11 4 4-4 4-4-4" />
      <path d="m8 12 4 4 6-6-4-4Z" />
      <path d="m16 8 3-3" />
      <path d="M9 21a6 6 0 0 0-6-6" />
    </svg>
  );
}
