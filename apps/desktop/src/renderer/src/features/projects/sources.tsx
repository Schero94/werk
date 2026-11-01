import type {SourceInput} from '@shared/inputs';
import type {Source, SourceKind} from '@shared/types';

import {FolderIcon} from '@/components/icons';

/** What the "Add" menu offers, one entry per kind. `pick` returns nothing when the user cancels. */
export const ADDABLE_KINDS: {
  kind: SourceKind;
  label: string;
  pick: () => Promise<SourceInput[]>;
}[] = [
  {
    kind: 'folder',
    label: 'Folder…',
    pick: async () =>
      (await window.rokura.pickFolders()).map(path => ({kind: 'folder', path})),
  },
];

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
