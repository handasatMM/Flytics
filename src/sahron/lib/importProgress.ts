import { useSyncExternalStore } from 'react';

/**
 * Live progress for a client-side סהרון import.
 *
 * שובל's loading screen asks the pod which stage it has reached
 * (`/db/load-progress`). A סהרון import never touches the pod, so there is
 * nothing to ask — but the worker knows exactly where it is, and what it knows
 * is measured rather than estimated: rows actually parsed, bytes actually read.
 * This carries those facts from the importer to the screen.
 *
 * It is a module-level store rather than props because the importer runs in
 * FlightSearchScreen while the screen is rendered by FlightDebriefApp, two
 * levels up a different branch. Threading a prop through both to carry
 * something neither of them uses would be worse than publishing it here.
 *
 * Deliberately NOT a scripted sequence of messages on a timer: every field
 * below is a count of work that has already happened.
 */

export type SahronImportPhase =
  /** Streaming the file into typed arrays. */
  | 'reading'
  /** Splitting into sorties and computing the stats. */
  | 'building';

export type SahronImportProgress = {
  phase: SahronImportPhase;
  rows: number;
  bytesRead: number;
  totalBytes: number;
};

let current: SahronImportProgress | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function setSahronImportProgress(next: SahronImportProgress): void {
  current = next;
  emit();
}

export function clearSahronImportProgress(): void {
  if (current === null) return;
  current = null;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getSnapshot(): SahronImportProgress | null {
  return current;
}

/** Null whenever no client-side import is in flight, which is how the loading
 * screen decides between this and asking the server. */
export function useSahronImportProgress(): SahronImportProgress | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
