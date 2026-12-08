import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LogoLoader } from '../../components/LogoLoader';
import { startImport, type MappingResolver } from './importer';
import type { ImportProgress } from '../../lib/types';
import { SchemaMappingDialog } from './SchemaMappingDialog';
import type { ColumnProfile, AutoMapProposal, ConfirmedMapping } from '../../lib/schema';
import { ROLES } from '../../lib/schema';
import { platformColumnName } from '../../lib/satcomColumnNames';
import type { SatcomPlatform } from '../../lib/satcomPlatforms';
import { useAdminScopes } from '../../lib/auth';
import {
  applySavedMapping, columnsFromProfiles, fetchSatcomMapping, initialChoicesFor,
  profilesFromColumns, saveSatcomMapping, type MappingChoices,
} from '../../lib/satcomMapping';

type MappingRequest = {
  fileName: string;
  headers: string[];
  profiles: ColumnProfile[];
  proposals: AutoMapProposal[];
  sampleRows: Record<string, string>[];
  /** Start from a saved connection's choices rather than the auto-proposal. */
  initialChoices?: MappingChoices;
  /** 'import' reads the file (and, for a manager, saves the choice);
   * 'edit' only saves the connection — opened from "ערוך חיבור". */
  mode: 'import' | 'edit';
  /** A manager's choice is saved as the platform's connection. */
  save: boolean;
  resolve: (mapping: ConfirmedMapping | null) => void;
};

/** Example values laid out as rows, for the window's sample column. */
function rowsFromExamples(profiles: ColumnProfile[]): Record<string, string>[] {
  const n = Math.max(0, ...profiles.map((p) => p.examples.length));
  return Array.from({ length: n }, (_, i) =>
    Object.fromEntries(profiles.map((p) => [p.name, p.examples[i] ?? ''])));
}

export function UploadPanel({ platform, initialFiles }: { platform: SatcomPlatform; initialFiles: File[] }) {
  const [progress, setProgress] = useState<ImportProgress>({ kind: 'idle' });
  const [dragOver, setDragOver] = useState(false);
  const [mappingReq, setMappingReq] = useState<MappingRequest | null>(null);
  // Only the module's managers ("מנהל") set or edit the saved connection.
  const isManager = useAdminScopes('satcom').length > 0;
  const multiTail = platform.format === 'multiTail';
  // Where the menu opens, in viewport pixels: it is fixed-positioned because
  // the top strip scrolls sideways (overflow-x) and would clip a dropdown.
  const [menuAt, setMenuAt] = useState<{ top: number; right: number } | null>(null);
  const menuOpen = menuAt !== null;
  const setMenuOpen = (open: boolean) => { if (!open) setMenuAt(null); };
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  useEffect(() => {
    if (!notice || notice.error) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  /**
   * Which mapping a file is read with:
   *  1. the platform's saved connection, when it fits the file - for everyone,
   *     without asking;
   *  2. otherwise, for a manager: the column window (starting from the saved
   *     choices, if any), and the answer is saved as the connection;
   *  3. otherwise, as before connections existed: a log maps itself, a table
   *     opens the column window.
   */
  const resolveMapping = useCallback<MappingResolver>(async (info) => {
    const saved = await fetchSatcomMapping(platform.id);
    if (saved) {
      const applied = applySavedMapping(saved, info.headers, info.profiles, multiTail);
      if (applied) return applied;
    }
    const ask = (save: boolean, initialChoices?: MappingChoices) =>
      new Promise<ConfirmedMapping | null>((resolve) => {
        // Drops the loading card, which would otherwise sit over the window
        // (a log is still mid-import here; a table already said so).
        setProgress({ kind: 'awaiting_mapping', fileName: info.fileName });
        setMappingReq({ ...info, initialChoices, mode: 'import', save, resolve });
      });
    if (isManager) {
      const proposed = Object.fromEntries(info.proposals.map((p) => [p.column, p.roleId ?? 'extra']));
      return ask(true, initialChoicesFor(info.headers, saved, proposed));
    }
    if (info.isLog) {
      const auto = info.logAuto;
      if (!auto) return null;
      return typeof auto === 'string' ? { error: auto } : auto;
    }
    return ask(false);
  }, [platform.id, multiTail, isManager]);

  const handleFiles = useCallback(async (files: FileList | File[]) => {
    const arr = Array.from(files);
    for (const f of arr) {
      try {
        await startImport(
          f,
          f.name.replace(/\.[^.]+$/, ''),
          setProgress,
          resolveMapping,
          { multiTail },
        );
      } catch {
        // progress already emitted the error
      }
    }
    // A success clears itself; an error stays until it is read and closed.
    setTimeout(() => setProgress((p) => (p.kind === 'error' ? p : { kind: 'idle' })), 1500);
  }, [multiTail, resolveMapping]);

  // "ערוך חיבור": the saved connection in the column window, saved on confirm.
  // With nothing saved yet, a file is picked instead - a manager's upload
  // opens the window and saves what is chosen there.
  const editConnection = async () => {
    setMenuOpen(false);
    const saved = await fetchSatcomMapping(platform.id);
    if (!saved) {
      setNotice({ text: 'עדיין אין חיבור שמור לפלטפורמה זו - בחרו קובץ, והחיבור שתגדירו יישמר.' });
      fileInputRef.current?.click();
      return;
    }
    const profiles = profilesFromColumns(saved.columns);
    setMappingReq({
      fileName: platform.name,
      headers: saved.columns.map((c) => c.name),
      profiles,
      proposals: [],
      sampleRows: rowsFromExamples(profiles),
      initialChoices: saved.choices,
      mode: 'edit',
      save: true,
      resolve: () => {},
    });
  };

  const confirmMapping = async (req: MappingRequest, mapping: ConfirmedMapping, choices: MappingChoices) => {
    setMappingReq(null);
    if (req.save) {
      try {
        await saveSatcomMapping(platform.id, { columns: columnsFromProfiles(req.profiles), choices });
        setNotice({ text: `החיבור של ${platform.name} נשמר - העלאות הבאות ישתמשו בו.` });
      } catch (e) {
        setNotice({ text: e instanceof Error ? e.message : String(e), error: true });
      }
    }
    req.resolve(mapping);
  };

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
        <div className={`upload-split${isManager ? ' with-menu' : ''}`} ref={menuRef}>
          <label className="upload-btn">
            <input ref={fileInputRef} type="file" accept=".csv,.xlsx,.xls,.xlsm,.log,.txt" multiple onChange={onInput} style={{ display: 'none' }} />
            Upload CSV/Excel/Log
          </label>
          {isManager && (
            <button
              type="button"
              className="upload-btn upload-menu-toggle"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title="אפשרויות"
              onClick={(e) => {
                if (menuOpen) { setMenuAt(null); return; }
                const r = e.currentTarget.getBoundingClientRect();
                setMenuAt({ top: r.bottom + 4, right: window.innerWidth - r.right });
              }}
            >
              ▾
            </button>
          )}
          {menuOpen && (
            <div className="upload-menu" role="menu" dir="rtl" style={{ top: menuAt.top, right: menuAt.right }}>
              <button type="button" role="menuitem" className="upload-menu-item" onClick={() => void editConnection()}>
                ערוך חיבור
              </button>
            </div>
          )}
        </div>
        {notice && (
          <span className={`upload-notice${notice.error ? ' error' : ''}`} dir="rtl">
            {notice.text}
            {notice.error && (
              <button type="button" className="upload-error-close" onClick={() => setNotice(null)} aria-label="סגירה">✕</button>
            )}
          </span>
        )}
        <ProgressView progress={progress} onDismiss={() => setProgress({ kind: 'idle' })} />
      </div>

      {mappingReq && (
        <SchemaMappingDialog
          fileName={mappingReq.fileName}
          headers={mappingReq.headers}
          profiles={mappingReq.profiles}
          proposals={mappingReq.proposals}
          sampleRows={mappingReq.sampleRows}
          initialChoices={mappingReq.initialChoices}
          requireRoles={multiTail ? ['tailId'] : undefined}
          // Roles named in the chosen platform's own words (platform2); platform1 as built in.
          roles={ROLES.map((r) => ({ ...r, label: platformColumnName(r.id) ?? r.label }))}
          title={mappingReq.mode === 'edit' ? `ערוך חיבור - ${platform.name}` : undefined}
          confirmLabel={mappingReq.mode === 'edit' ? 'שמור' : undefined}
          note={mappingReq.save
            ? `החיבור יישמר עבור ${platform.name}: בהעלאות הבאות הקבצים ייקראו לפיו, בלי לשאול שוב.`
            : undefined}
          onConfirm={(m, choices) => void confirmMapping(mappingReq, m, choices)}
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
