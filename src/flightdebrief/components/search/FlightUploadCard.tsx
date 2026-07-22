import { useCallback, useState } from 'react';
import { useFlightDebriefStore } from '../../features/aircraft/store';
import { importFlightsFromCsv } from '../../lib/api';

type Props = {
  /** The parent switches to a full-screen loading view on start, unmounting this card. */
  onUploadStart: () => void;
  onUploadSuccess: (flightIds: string[]) => void;
  onUploadError: (message: string) => void;
};

export function FlightUploadCard({ onUploadStart, onUploadSuccess, onUploadError }: Props) {
  const [dragOver, setDragOver] = useState(false);
  const addFlight = useFlightDebriefStore((s) => s.addFlight);

  const handleFile = useCallback(async (file: File) => {
    onUploadStart();
    try {
      const response = await importFlightsFromCsv(file);
      for (const flight of response.flights) addFlight(flight);
      onUploadSuccess(response.flights.map((f) => f.id));
    } catch (e) {
      onUploadError(e instanceof Error ? e.message : String(e));
    }
  }, [addFlight, onUploadStart, onUploadSuccess, onUploadError]);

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
        <span className="debrief-upload-text">גרור קובץ CSV לכאן או לחץ לבחירה</span>
      </label>
    </div>
  );
}
