import { useCallback, useState } from 'react';
import { useFlightDebriefStore } from '../../features/aircraft/store';
import { importFlightsFromCsv, profileCsv, saveColumnMapping } from '../../lib/api';
import type { ProfileCsvResponse } from '../../lib/apiTypes';
import { ColumnMappingDialog } from '../mapping/ColumnMappingDialog';
import type { ColumnMappingResult } from '../mapping/ColumnMappingDialog';

type Props = {
  /** The parent switches to a full-screen loading view on start, unmounting this card. */
  onUploadStart: () => void;
  onUploadSuccess: (flightIds: string[]) => void;
  onUploadError: (message: string) => void;
};

/** Set while the mapping screen is open, so confirming it knows which file to import. */
type PendingUpload = { file: File; profile: ProfileCsvResponse };

export function FlightUploadCard({ onUploadStart, onUploadSuccess, onUploadError }: Props) {
  const [dragOver, setDragOver] = useState(false);
  const [pending, setPending] = useState<PendingUpload | null>(null);
  const [mappingBusy, setMappingBusy] = useState(false);
  const [mappingError, setMappingError] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const addFlight = useFlightDebriefStore((s) => s.addFlight);

  const runImport = useCallback(async (file: File, mapping?: ColumnMappingResult) => {
    const response = await importFlightsFromCsv(file, 'auto', undefined, mapping);
    for (const flight of response.flights) addFlight(flight);
    onUploadSuccess(response.flights.map((f) => f.id));
  }, [addFlight, onUploadSuccess]);

  /**
   * Profile the file first, and only interrupt with the mapping screen when
   * this file actually needs wiring. A saved mapping that already covers every
   * required role goes straight to import — that's what makes it a one-time
   * step rather than a prompt on every upload.
   */
  const handleFile = useCallback(async (file: File) => {
    setInspecting(true);
    try {
      const profile = await profileCsv(file);
      if (savedMappingCovers(profile)) {
        setInspecting(false);
        onUploadStart();
        await runImport(file);
        return;
      }
      setInspecting(false);
      setMappingError(null);
      setPending({ file, profile });
    } catch (e) {
      setInspecting(false);
      onUploadError(e instanceof Error ? e.message : String(e));
    }
  }, [onUploadStart, onUploadError, runImport]);

  const handleConfirmMapping = useCallback(async (mapping: ColumnMappingResult, remember: boolean) => {
    if (!pending) return;
    setMappingBusy(true);
    setMappingError(null);
    try {
      // Saved before the import so the wiring survives even if this particular
      // file then fails to parse for an unrelated reason.
      if (remember) await saveColumnMapping(mapping);
      const { file } = pending;
      setPending(null);
      setMappingBusy(false);
      onUploadStart();
      await runImport(file, mapping);
    } catch (e) {
      setMappingBusy(false);
      const message = e instanceof Error ? e.message : String(e);
      // Keep the dialog open on a mapping-shaped failure so the wiring can be
      // corrected in place instead of starting the upload over.
      if (pending) setMappingError(message);
      else onUploadError(message);
    }
  }, [pending, onUploadStart, onUploadError, runImport]);

  const onInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    e.target.value = '';
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  return (
    <>
      <div className="debrief-upload-card">
        <div className="debrief-upload-header">
          <span className="debrief-upload-title">📤 העלאת קובץ גיחה</span>
        </div>

        <label
          className={`debrief-upload-dropzone ${dragOver ? 'drag-over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          <input type="file" accept=".csv,.xlsx" onChange={onInput} style={{ display: 'none' }} />
          <span className="debrief-upload-icon">⬆</span>
          <span className="debrief-upload-text">
            {inspecting ? 'קורא את העמודות…' : 'גרור קובץ CSV לכאן או לחץ לבחירה'}
          </span>
        </label>
      </div>

      {pending && (
        <ColumnMappingDialog
          profile={pending.profile}
          busy={mappingBusy}
          error={mappingError}
          onConfirm={handleConfirmMapping}
          onCancel={() => { setPending(null); setMappingError(null); }}
        />
      )}
    </>
  );
}

/**
 * Whether the saved mapping is enough to import this file without asking.
 *
 * Requires every required role to be wired to a column the file actually has,
 * plus a usable time source. Anything less — a first-ever upload, a renamed
 * column, a different export — opens the screen rather than falling back to
 * auto-matching, because a silent re-guess is exactly what the saved mapping
 * exists to prevent.
 */
function savedMappingCovers(profile: ProfileCsvResponse): boolean {
  const saved = profile.savedMapping;
  if (!saved) return false;

  const headers = new Set(profile.headers);
  const wiredRoles = new Set(
    Object.entries(saved.roleByColumn)
      .filter(([column]) => headers.has(column))
      .map(([, roleId]) => roleId),
  );

  const hasTime = wiredRoles.has('timestamp') || (wiredRoles.has('date') && wiredRoles.has('time'));
  if (!hasTime) return false;

  return profile.roles.every((role) => !role.required || wiredRoles.has(role.id));
}
