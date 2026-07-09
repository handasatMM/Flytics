import { useCallback, useState } from 'react';
import { startImport } from './importer';
import type { ImportProgress } from '../../lib/types';
import { SchemaMappingDialog } from './SchemaMappingDialog';
import type { ColumnProfile, AutoMapProposal, ConfirmedMapping } from '../../lib/schema';
import type { CsvTextEncoding } from '../../lib/csv/encoding';

type MappingRequest = {
  fileName: string;
  headers: string[];
  profiles: ColumnProfile[];
  proposals: AutoMapProposal[];
  sampleRows: Record<string, string>[];
  resolve: (mapping: ConfirmedMapping | null) => void;
};

const CSV_ENCODING_OPTIONS: { value: CsvTextEncoding; label: string }[] = [
  { value: 'auto', label: 'Auto (detect)' },
  { value: 'utf-8', label: 'UTF-8' },
  { value: 'windows-1255', label: 'Hebrew (Windows-1255)' },
  { value: 'windows-1252', label: 'Western (Windows-1252)' },
  { value: 'iso-8859-8', label: 'Latin/Hebrew (ISO-8859-8)' },
];

export function UploadPanel() {
  const [progress, setProgress] = useState<ImportProgress>({ kind: 'idle' });
  const [dragOver, setDragOver] = useState(false);
  const [mappingReq, setMappingReq] = useState<MappingRequest | null>(null);
  const [csvEncoding, setCsvEncoding] = useState<CsvTextEncoding>('auto');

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
          { csvEncoding },
        );
      } catch {
        // progress already emitted the error
      }
    }
    setTimeout(() => setProgress({ kind: 'idle' }), 1500);
  }, [csvEncoding]);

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
        <label className="upload-encoding" title="Text encoding for CSV from Excel (regional / Hebrew). Use Auto or pick a match if column names look wrong.">
          CSV text
          <select
            value={csvEncoding}
            onChange={(e) => setCsvEncoding(e.target.value as CsvTextEncoding)}
          >
            {CSV_ENCODING_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </label>
        <label className="upload-btn">
          <input type="file" accept=".csv,.xlsx" multiple onChange={onInput} style={{ display: 'none' }} />
          Upload CSV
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
