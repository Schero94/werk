import type {ThreadSummary} from '@n8n-werk/protocol/host-api/types';
import {FolderPlusIcon, PencilIcon, Trash2Icon} from 'lucide-react';
import {type DragEvent, type ReactNode, useMemo, useState} from 'react';

import {ChevronDownIcon, FolderIcon} from '@/components/icons';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {cn} from '@/lib/utils';

import {
  folderMoved,
  folderOpened,
  renamedFolder,
  type ThreadFolder,
  threadFiled,
  threadsIn,
  threadTree,
  withoutFolder,
} from './folder-model';
import {createFolder, current, save, useFolders} from './folder-store';
import {SidebarLabel, SidebarRow, SidebarRowMain} from './sidebar-parts';
import {GroupNeedDot} from './thread-group-items';

const THREAD_MIME = 'application/x-werk-thread';
const FOLDER_MIME = 'application/x-werk-folder';
/** The indent and guide line under an open folder or a thread with sub-threads. */
const GUIDE =
  'ml-[15px] mt-px border-l border-hairline-soft pl-1 flex flex-col gap-px';

const dragged = (e: DragEvent) =>
  e.dataTransfer.types.includes(THREAD_MIME) ||
  e.dataTransfer.types.includes(FOLDER_MIME);

/**
 * Home's threads as the user sorted them: their folders first, then the threads at the top level, each with the
 * sub-threads it started nested under it. Drag a thread or a folder onto a folder to move it there, or onto the empty
 * space below to move it to the top level.
 */
export function FolderTree({
  threads,
  renaming,
  onRenaming,
  renderThread,
}: {
  /** The threads to sort, newest first. */
  threads: ThreadSummary[];
  /** The folder whose name is being edited, if one is. */
  renaming: string | null;
  onRenaming: (id: string | null) => void;
  /** A thread's row, given the list of its sub-threads to show under it, if it has any. */
  renderThread: (thread: ThreadSummary, subThreads: ReactNode) => ReactNode;
}): ReactNode {
  const state = useFolders();
  const tree = useMemo(() => threadTree(threads, state), [threads, state]);
  const [over, setOver] = useState<string | null>(null);

  const drop = (target: string | null) => (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(null);
    const t = e.dataTransfer.getData(THREAD_MIME);
    const f = e.dataTransfer.getData(FOLDER_MIME);
    if (t) save(threadFiled(current(), t, target));
    else if (f && f !== target) save(folderMoved(current(), f, target));
  };

  const dragOver = (target: string) => (e: DragEvent) => {
    if (!dragged(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setOver(target);
  };

  const thread = (t: ThreadSummary): ReactNode => {
    const kids = tree.kids.get(t.id);

    return renderThread(
      t,
      kids && <ul className={GUIDE}>{kids.map(thread)}</ul>,
    );
  };

  const level = (parentId: string | null): ReactNode[] => [
    ...state.folders
      .filter(f => f.parentId === parentId)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(f => {
        const open = !state.closed.includes(f.id);

        return (
          <FolderItem
            key={f.id}
            folder={f}
            open={open}
            highlighted={over === f.id}
            renaming={renaming === f.id}
            inside={open ? [] : threadsIn(tree, state.folders, f.id)}
            onToggle={() => save(folderOpened(current(), f.id, !open))}
            onRename={name => {
              onRenaming(null);
              if (name) save(renamedFolder(current(), f.id, name));
            }}
            onStartRename={() => onRenaming(f.id)}
            onNewFolder={() => onRenaming(createFolder(f.id))}
            onDelete={() => save(withoutFolder(current(), f.id))}
            onDragOver={dragOver(f.id)}
            onDragLeave={() => setOver(o => (o === f.id ? null : o))}
            onDrop={drop(f.id)}
          >
            {level(f.id)}
          </FolderItem>
        );
      }),
    ...(tree.roots.get(parentId) ?? []).map(thread),
  ];

  return (
    <div
      className="flex min-h-full flex-1 flex-col"
      onDragStart={e => {
        const row = (e.target as HTMLElement).closest<HTMLElement>(
          '[data-archive-row]',
        );

        if (row?.dataset.archiveRow)
          e.dataTransfer.setData(THREAD_MIME, row.dataset.archiveRow);
      }}
      onDragOver={dragOver('top')}
      onDragLeave={e => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setOver(null);
      }}
      onDrop={drop(null)}
    >
      <ul className="flex flex-col gap-px">{level(null)}</ul>
      <div
        aria-hidden
        className={cn(
          'mx-2 mt-1 min-h-10 flex-1 rounded-(--radius-sm) border border-dashed border-transparent transition-colors',
          over === 'top' && 'border-hairline-strong bg-floor-hover/40',
        )}
      />
    </div>
  );
}

function FolderItem({
  folder,
  open,
  highlighted,
  renaming,
  inside,
  onToggle,
  onRename,
  onStartRename,
  onNewFolder,
  onDelete,
  onDragOver,
  onDragLeave,
  onDrop,
  children,
}: {
  folder: ThreadFolder;
  open: boolean;
  highlighted: boolean;
  renaming: boolean;
  /** Its threads, for the dot that shows while it's folded. */
  inside: ThreadSummary[];
  onToggle: () => void;
  onRename: (name: string | null) => void;
  onStartRename: () => void;
  onNewFolder: () => void;
  onDelete: () => void;
  onDragOver: (e: DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: DragEvent) => void;
  children: ReactNode[];
}): ReactNode {
  const row = (
    <SidebarRow
      draggable={!renaming}
      onDragStart={e => {
        e.stopPropagation();
        e.dataTransfer.setData(FOLDER_MIME, folder.id);
      }}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={cn(
        'h-[28px]',
        highlighted && 'bg-floor-hover ring-1 ring-inset ring-hairline-strong',
      )}
    >
      {renaming ? (
        <FolderNameInput initial={folder.name} onDone={onRename} />
      ) : (
        <SidebarRowMain
          aria-expanded={open}
          className="gap-2 pr-1"
          onClick={onToggle}
          onDoubleClick={onStartRename}
        >
          <span className="flex w-4 shrink-0 justify-center text-muted-ink">
            <FolderIcon size={14} />
          </span>
          <SidebarLabel className="text-[12.5px] font-medium">
            {folder.name}
          </SidebarLabel>
          <ChevronDownIcon
            size={12}
            aria-hidden
            className={cn(
              'shrink-0 text-muted-soft transition-transform duration-(--duration-fast) motion-reduce:transition-none',
              !open && '-rotate-90',
            )}
          />
        </SidebarRowMain>
      )}
      {!open && (
        <span className="flex w-6 shrink-0 justify-center pr-2">
          <GroupNeedDot threads={inside} />
        </span>
      )}
    </SidebarRow>
  );

  return (
    <li>
      <ContextMenu>
        <ContextMenuTrigger render={row} />
        <ContextMenuContent className="min-w-48">
          <ContextMenuItem onClick={onNewFolder}>
            <FolderPlusIcon size={13} />
            New folder inside
          </ContextMenuItem>
          <ContextMenuItem onClick={onStartRename}>
            <PencilIcon size={13} />
            Rename
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={onDelete}>
            <Trash2Icon size={13} />
            Delete folder (keeps its threads)
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {open && children.length > 0 && <ul className={GUIDE}>{children}</ul>}
    </li>
  );
}

/** The folder's name, editable in place: Enter or leaving it saves, Escape keeps the old one. */
function FolderNameInput({
  initial,
  onDone,
}: {
  initial: string;
  onDone: (name: string | null) => void;
}): ReactNode {
  const [value, setValue] = useState(initial);
  const done = (name: string | null) => onDone(name?.trim() || null);

  return (
    <input
      // It appears because the user made or chose to rename the folder.
      autoFocus
      onFocus={e => e.currentTarget.select()}
      aria-label="Folder name"
      value={value}
      maxLength={80}
      className="mx-1 h-[22px] min-w-0 flex-1 rounded-(--radius-xs) bg-surface px-1.5 text-[12.5px] text-ink ring-1 ring-hairline-strong outline-none"
      onChange={e => setValue(e.target.value)}
      onBlur={() => done(value)}
      onKeyDown={e => {
        if (e.key === 'Enter') done(value);
        else if (e.key === 'Escape') done(null);
      }}
    />
  );
}
