import type {ThreadImportPreview} from '@n8n-loop/protocol/host-api/thread-bundle';
import {useSyncExternalStore} from 'react';

import {host, local} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {notify} from '@/lib/notify';

/** Which export or import dialog is open. Kept outside React so a sidebar row and the palette can open them. */
interface BundleState {
  /** The thread being saved as a problem report. */
  exporting: {threadId: string} | null;
  /** A picked file, read and waiting for the user to choose a project. */
  importing: ThreadImportPreview | null;
}

let state: BundleState = {exporting: null, importing: null};
const listeners = new Set<() => void>();

function set(patch: Partial<BundleState>): void {
  state = {...state, ...patch};
  for (const l of listeners) l();
}

export function useBundleState(): BundleState {
  return useSyncExternalStore(
    l => {
      listeners.add(l);

      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** Exporting writes a file, so it needs a host on this computer; the web client hides it. */
export const canExport = (): boolean => local() !== undefined;

export function openExport(threadId: string): void {
  set({exporting: {threadId}});
}

export function closeExport(): void {
  set({exporting: null});
}

/** Asks for a `.loopthread` file and, once it's read, opens the import dialog for it. */
export async function openImport(): Promise<void> {
  const api = local();
  if (!api) return;

  try {
    const preview = await api.openThreadImport();
    if (preview) set({importing: preview});
  } catch (err) {
    notify(`Couldn't open that file: ${ipcErrorMessage(err)}`, 'error');
  }
}

/** Closes the import dialog, letting the host drop the file it read unless it was imported. */
export function closeImport(imported = false): void {
  const token = state.importing?.token;
  set({importing: null});
  if (token && !imported) void host.discardThreadImport(token);
}
