import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LogoLoader } from '../../components/LogoLoader';
import { startImport } from './importer';
import type { ImportProgress } from '../../lib/types';
import { SchemaMappingDialog } from './SchemaMappingDialog';
import type { ColumnProfile, AutoMapProposal, ConfirmedMapping } from '../../lib/schema';
import type { SatcomPlatform } from '../../lib/satcomPlatforms';

type MappingRequest = {
  fileName: string;
  headers: string[];
  profiles: ColumnProfile[];
  proposals: AutoMapProposal[];
  sampleRows: Record<string, string>[];
  resolve: (mapping: ConfirmedMapping | null) => void;
};

export function UploadPanel({ platform, initialFiles }: { platform: SatcomPlatform; initialFiles: File[] }) {
  const [progress, setProgress] = useState<ImportProgress>({ kind: 'idle' });
  const [dragOver, setDragOver] = useState(false);
  const [mappingReq, setMappingReq] = useState<MappingRequest | null>(null);

  const handleFiles = useCallback(async (files: FileList | File[]) => {
    const arr = Array.from(files);
    for (const f of arr) {
      try {
        await startImport(
          f,
          f.name.replace(/\.[^.]+$/, ''),
          setProgress,
          (info) => new Promise<ConfirmedMapping | null>((resolve) => {
            setMappingReq({ ...info, resolve });
          }),
          { multiTail: platform.format === 'multiTail' },
        );
      } catch {
        // progress already emitted the error
      }
    }
    // A success clears itself; an error stays until it is read and closed.
    setTimeout(() => setProgress((p) => (p.kind === 'error' ? p : { kind: 'idle' })), 1500);
  }, [platform.format]);

  // Files dropped on the platform screen are imported as soon as this mounts —
  // once, even under StrictMode's double effect run.
  const consumed = useRef<File[] | null>(null);
  useEffect(() => {
    if (initialFiles.length === 0 || consumed.current === initialFiles) return;
    consumed.current = initialFiles;
    void handleFiles(initialFiles);
  }, [initialFiles, handleFiles]);

  const onInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) handleFiles(e.target.files);
    e.target.value = '';
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
  };

  return (
    <>
      <div
        className={`upload-panel ${dragOver ? 'drag-over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        <label className="upload-btn">
          <input type="file" accept=".csv,.xlsx,.xls,.xlsm,.log,.txt" multiple onChange={onInput} style={{ display: 'none' }} />
          Upload CSV/Excel/Log
        </label>
        <ProgressView progress={progress} onDismiss={() => setProgress({ kind: 'idle' })} />
      </div>

      {mappingReq && (
        <SchemaMappingDialog
          fileName={mappingReq.fileName}
          headers={mappingReq.headers}
          profiles={mappingReq.profiles}
          proposals={mappingReq.proposals}
          sampleRows={mappingReq.sampleRows}
          onConfirm={(m) => {
            mappingReq.resolve(m);
            setMappingReq(null);
          }}
          onCancel={() => {
            mappingReq.resolve(null);
            setMappingReq(null);
          }}
        />
      )}
    </>
  );
}

function ProgressView({ progress, onDismiss }: { progress: ImportProgress; onDismiss: () => void }) {
  if (progress.kind === 'idle') return null;
  if (progress.kind === 'error') {
    return (
      <div className="upload-error-banner" role="alert" dir="auto">
        <div>
          <strong dir="ltr">{progress.fileName}</strong>
          <div>{progress.message}</div>
        </div>
        <button type="button" className="upload-error-close" onClick={onDismiss} aria-label="סגירה">✕</button>
      </div>
    );
  }
  if (progress.kind === 'done') {
    return <span className="progress ok">✓ {progress.fileName} loaded</span>;
  }
  if (progress.kind === 'cancelled') {
    return <span className="progress">✕ {progress.fileName} cancelled</span>;
  }
  if (progress.kind === 'awaiting_mapping') {
    return <span className="progress">Waiting for column mapping…</span>;
  }
  return <LoadingOverlay progress={progress} />;
}

/** What each stage of an import is doing, in the words shown to the user. */
const STAGE_TITLE: Record<string, string> = {
  reading: 'קורא את הקובץ',
  reading_log: 'קורא את קובץ הלוג',
  profiling: 'מזהה את השדות',
  parsing: 'ממיר לנתונים',
  validating: 'בודק את הנתונים',
  deriving: 'בונה מסלולים',
};

/**
 * A card over the map while a file loads. The bar is filled only by what the
 * import measures (a log reports how far through its lines it is); when the
 * amount is unknown — a CSV — the bar runs without a number rather than
 * showing a made-up one.
 */
function LoadingOverlay({ progress }: { progress: ImportProgress }) {
  if (!('fileName' in progress)) return null;
  const percent = progress.percent;
  let detail = '';
  if (progress.kind === 'reading_log') detail = `${progress.rows.toLocaleString()} שורות טלמטריה`;
  else if (progress.kind === 'parsing') detail = `${progress.rows.toLocaleString()} שורות`;
  else if (progress.kind === 'deriving' && progress.steps && progress.steps > 1) {
    detail = `מטוס ${progress.step} מתוך ${progress.steps}`;
  }

  return createPortal(
    <div className="satcom-loading-backdrop" dir="rtl">
      <div className="satcom-loading-card">
        <LogoLoader size={56} />
        <span className="satcom-loading-title">{STAGE_TITLE[progress.kind] ?? 'טוען'}</span>
        <span className="satcom-loading-file" dir="ltr">{progress.fileName}</span>
        <div
          className={`satcom-loading-bar ${percent == null ? 'indeterminate' : ''}`}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <div className="satcom-loading-fill" style={percent == null ? undefined : { width: `${percent}%` }} />
        </div>
        <span className="satcom-loading-detail">
          {percent != null && <strong>{percent}%</strong>}
          {percent != null && detail && ' · '}
          {detail}
        </span>
      </div>
    </div>,
    document.body,
  );
}
