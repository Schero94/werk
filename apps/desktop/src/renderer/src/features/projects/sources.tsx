import type {SourceInput} from '@rokura/protocol/host-api/inputs';
import type {Source, SourceKind} from '@rokura/protocol/host-api/types';

import {FolderIcon} from '@/components/icons';
import {local} from '@/lib/host';

interface AddableKind {
  kind: SourceKind;
  label: string;
  /** Returns nothing when the user cancels. */
  pick: () => Promise<SourceInput[]>;
}

/**
 * What the "Add" menu offers, one entry per kind. Folders are picked with the host machine's own dialog, so a remote
 * host offers none until it has a folder browser of its own.
 */
export function addableKinds(): AddableKind[] {
  const api = local();
  if (!api) return [];

  return [
    {
      kind: 'folder',
      label: 'Folder…',
      pick: async () =>
        (await api.pickFolders()).map(path => ({kind: 'folder', path})),
    },
  ];
}

export function SourceIcon({
  kind,
  size = 14,
}: {
  kind: SourceKind;
  size?: number;
}) {
  switch (kind) {
    case 'folder':
      return <FolderIcon size={size} />;
  }
}

/** A secondary line identifying the source, e.g. a folder's path. */
export function sourceDetail(a: Pick<Source, 'kind' | 'path'>): string {
  switch (a.kind) {
    case 'folder':
      return a.path;
  }
}

/** The name an source will likely get before the project is saved. */
export function draftName(a: SourceInput): string {
  switch (a.kind) {
    case 'folder':
      return a.path.split(/[\\/]/).filter(Boolean).at(-1) ?? a.path;
  }
}
