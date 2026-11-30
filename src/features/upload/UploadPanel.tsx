import { useCallback, useEffect, useRef, useState } from 'react';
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
    setTimeout(() => setProgress({ kind: 'idle' }), 1500);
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
        <ProgressView progress={progress} />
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

function ProgressView({ progress }: { progress: ImportProgress }) {
  if (progress.kind === 'idle') return null;
  if (progress.kind === 'error') {
    return <span className="progress error" title={progress.message}>⚠ {progress.fileName}: {progress.message}</span>;
  }
  if (progress.kind === 'done') {
    return <span className="progress ok">✓ {progress.fileName} loaded</span>;
  }
  if (progress.kind === 'cancelled') {
    return <span className="progress">✕ {progress.fileName} cancelled</span>;
  }
  if (progress.kind === 'parsing') {
    const pct = progress.totalBytes
      ? Math.min(100, Math.round((progress.bytesRead / progress.totalBytes) * 100))
      : null;
    return (
      <span className="progress">
        Parsing {progress.fileName} — {progress.rows.toLocaleString()} rows
        {pct != null ? ` · ${pct}%` : ''}
      </span>
    );
  }
  if (progress.kind === 'awaiting_mapping') {
    return <span className="progress">Waiting for column mapping…</span>;
  }
  return <span className="progress">{progress.kind}… {progress.fileName}</span>;
}
