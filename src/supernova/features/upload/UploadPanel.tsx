import { useCallback, useState } from 'react';
import { startSupernovaImport } from './importer';
import type { SupernovaImportProgress } from '../../lib/types';
import { SchemaMappingDialog } from '../../../features/upload/SchemaMappingDialog';
import { SheetMergeDialog } from './SheetMergeDialog';
import type { ColumnProfile, AutoMapProposal, ConfirmedMapping } from '../../../lib/schema';
import { SUPERNOVA_ROLES } from '../../lib/schema/roles';
import type { ExcelSheetInfo } from '../../lib/excel/parseWorkbook';

type MappingRequest = {
  fileName: string;
  headers: string[];
  profiles: ColumnProfile[];
  proposals: AutoMapProposal[];
  sampleRows: Record<string, string>[];
  resolve: (mapping: ConfirmedMapping | null) => void;
};

type SheetRequest = {
  fileName: string;
  sheets: ExcelSheetInfo[];
  resolve: (selected: string[] | null) => void;
};

export function UploadPanel() {
  const [progress, setProgress] = useState<SupernovaImportProgress>({ kind: 'idle' });
  const [dragOver, setDragOver] = useState(false);
  const [mappingReq, setMappingReq] = useState<MappingRequest | null>(null);
  const [sheetReq, setSheetReq] = useState<SheetRequest | null>(null);

  const handleFiles = useCallback(async (files: FileList | File[]) => {
    const arr = Array.from(files);
    for (const f of arr) {
      try {
        await startSupernovaImport(
          f,
          f.name.replace(/\.[^.]+$/, ''),
          setProgress,
          (info) => new Promise<ConfirmedMapping | null>((resolve) => {
            setMappingReq({ ...info, resolve });
          }),
          {
            resolveSheets: (info) => new Promise<string[] | null>((resolve) => {
              setSheetReq({ ...info, resolve });
            }),
          },
        );
      } catch {
        // progress already emitted the error
      }
    }
    setTimeout(() => setProgress({ kind: 'idle' }), 1500);
  }, []);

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
          <input type="file" accept=".csv,.xlsx,.xls,.xlsm,.xlsb" multiple onChange={onInput} style={{ display: 'none' }} />
          Upload CSV/Excel
        </label>
        <ProgressView progress={progress} />
      </div>

      {sheetReq && (
        <SheetMergeDialog
          fileName={sheetReq.fileName}
          sheets={sheetReq.sheets}
          onConfirm={(names) => {
            sheetReq.resolve(names);
            setSheetReq(null);
          }}
          onCancel={() => {
            sheetReq.resolve(null);
            setSheetReq(null);
          }}
        />
      )}

      {mappingReq && (
        <SchemaMappingDialog
          fileName={mappingReq.fileName}
          headers={mappingReq.headers}
          profiles={mappingReq.profiles}
          proposals={mappingReq.proposals}
          sampleRows={mappingReq.sampleRows}
          roles={SUPERNOVA_ROLES}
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

function ProgressView({ progress }: { progress: SupernovaImportProgress }) {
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
  if (progress.kind === 'awaiting_sheets') {
    return <span className="progress">Waiting for sheet selection…</span>;
  }
  return <span className="progress">{progress.kind}… {progress.fileName}</span>;
}
