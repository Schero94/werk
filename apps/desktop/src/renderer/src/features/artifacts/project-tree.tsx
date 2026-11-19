import type {DirEntry} from '@n8n-loop/protocol/host-api/artifacts';
import {cn} from 'cn';
import {
  ChevronRightIcon,
  ChevronsDownUpIcon,
  EllipsisIcon,
  FileIcon,
  FolderIcon,
  FolderOpenIcon,
  RotateCwIcon,
} from 'lucide-react';
import {
  type DragEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {isBoolean, useStoredState} from '@/app/use-stored-state';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {scrollRowIntoView, VirtualRows} from '@/components/virtual-rows';
import {ContentSearch} from '@/features/explorer/content-search';
import {RowMenuContent} from '@/features/explorer/row-menu';
import {SidebarAction, SidebarScroll, SidebarSection} from '@/features/sidebar';
import {host, local} from '@/lib/host';
import {notify} from '@/lib/notify';

import {canDropOn} from './tree-move';

/** A folder's entries once read, an error, or undefined while it loads. */
type Listing = DirEntry[] | {error: string} | undefined;

/**
 * A line of the tree: a file or folder, a note standing in for a folder's entries while they load, when there are
 * none, or when they can't be read, or the inline input for a new file or folder being named.
 */
type Row =
  | {path: string; depth: number; entry: DirEntry}
  | {path: string; depth: number; note: string}
  | {path: string; depth: number; editing: 'new-file' | 'new-folder'};

/** What's being named inline: a new entry inside `dir`, or a rename of the entry at `path`. */
type Editing =
  | {kind: 'new-file' | 'new-folder'; dir: string}
  | {kind: 'rename'; path: string};

/** Every row is this tall, so the tree can draw only the rows in view. */
const ROW_HEIGHT = 26;

/** Where a file watch can't run, the tree polls for on-disk changes this often instead. */
const POLL_MS = 4000;

/** The last Cmd+Shift+F a tree acted on. Kept outside the tree, so a tree mounted by the press itself (the panel was closed) still opens the search. */
let searchSeen = 0;

/** Marks a drag as one of the tree's own rows, so drop targets can tell it apart from a dragged-in file. */
const DRAG_TYPE = 'application/x-n8n-loop-tree-path';

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const parentOf = (path: string) =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** The path without its folder: what "Copy Relative Path" gives, since a folder's own name isn't part of it. */
const relOf = (path: string) => {
  const i = path.indexOf('/');

  return i < 0 ? '' : path.slice(i + 1);
};

/**
 * The project's folders as a tree, each folder read when it's opened. A revealed file or folder has its folders opened
 * down to it and is scrolled to. Paths are "folder-name/rest", which readFile and listDir both understand. Right-click
 * a row to create, rename, delete, or reveal it; Cmd+Shift+F opens a search in the files' contents instead.
 */
export function ProjectTree({
  active,
  reveal,
  selected,
  onSelect,
  search,
}: {
  /** Whether the tree is on screen, so a revealed file can be scrolled to. */
  active: boolean;
  /** n changes on each request, so the same path can be revealed again. */
  reveal?: {path: string; n: number} | null;
  selected: string | null;
  /** A file was clicked. */
  onSelect: (path: string) => void;
  /** Changes on each Cmd+Shift+F, to open a search in the files' contents. */
  search?: number;
}) {
  const [listings, setListings] = useState<ReadonlyMap<string, Listing>>(
    new Map(),
  );

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [cursor, setCursor] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [draft, setDraft] = useState('');
  const submittedRef = useRef(false);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  // Both default true, so the tree shows what it always has until a user opts into hiding either.
  const [showDotfiles, setShowDotfiles] = useStoredState(
    'n8n-loop.explorer.show-dotfiles',
    true,
    isBoolean,
  );

  const [showIgnored, setShowIgnored] = useStoredState(
    'n8n-loop.explorer.show-ignored',
    true,
    isBoolean,
  );

  const filtersRef = useRef({dotfiles: showDotfiles, ignored: showIgnored});

  const load = useCallback((dir: string) => {
    host.listDir(dir, filtersRef.current).then(
      list => setListings(prev => new Map(prev).set(dir, list)),
      (err: Error) =>
        setListings(prev => new Map(prev).set(dir, {error: err.message})),
    );
  }, []);

  useEffect(() => load(''), [load]);

  // One folder: its contents are the tree's top level, as an editor shows a workspace with one root.
  const top = listings.get('');
  const single =
    Array.isArray(top) && top.length === 1 && top[0]!.dir ? top[0]!.name : null;

  const rootDir = single ?? '';
  useEffect(() => {
    if (single && !listings.has(single)) load(single);
  }, [single, listings, load]);

  // Revealing a path: open each folder above it, and scroll it into view once its row is drawn.
  const listingsRef = useRef(listings);
  useEffect(() => {
    listingsRef.current = listings;
  }, [listings]);

  const scrollTo = useRef<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const revealPath = reveal?.path;
  useEffect(() => {
    if (!revealPath) return;
    const parts = revealPath.split('/').filter(Boolean);
    const dirs = parts
      .slice(0, -1)
      .map((_, i) => parts.slice(0, i + 1).join('/'));

    setExpanded(prev => new Set([...prev, ...dirs]));
    for (const d of dirs) if (!listingsRef.current.has(d)) load(d);
    scrollTo.current = revealPath;
  }, [revealPath, reveal?.n, load]);

  const reload = () => {
    setListings(new Map());
    load('');
    for (const dir of expanded) load(dir);
  };

  const toggleDotfiles = (next: boolean) => {
    filtersRef.current = {...filtersRef.current, dotfiles: next};
    setShowDotfiles(next);
    reload();
  };

  const toggleIgnored = (next: boolean) => {
    filtersRef.current = {...filtersRef.current, ignored: next};
    setShowIgnored(next);
    reload();
  };

  // Opening a search (Cmd+Shift+F) swaps the tree for a search panel; focusSignal re-focuses it on each repeat press.
  const [searching, setSearching] = useState(false);
  const [focusSignal, setFocusSignal] = useState(0);
  useEffect(() => {
    if (search === undefined || search === searchSeen) return;
    searchSeen = search;
    setSearching(true);
    setFocusSignal(n => n + 1);
  }, [search]);

  // The host watches the folders shown and says which changed; only folders already read are read again. 'off' is
  // where it can't watch (EMFILE, a cloud thread, a remote host): the tree polls instead.
  const [watch, setWatch] = useState<'starting' | 'on' | 'off'>('starting');
  const loaded = top !== undefined;
  const files = local();
  useEffect(() => {
    if (!loaded || !files) return;
    let live = true;
    const off = files.onFilesChanged(e => {
      if ('failed' in e) return setWatch('off');
      for (const dir of e.dirs) if (listingsRef.current.has(dir)) load(dir);
    });

    files.watchFiles(rootDir).then(
      () => live && setWatch('on'),
      () => live && setWatch('off'),
    );

    return () => {
      live = false;
      off();
      setWatch('starting');
      void files.unwatchFiles().catch(() => {});
    };
  }, [loaded, files, rootDir, load]);

  useEffect(() => {
    if ((files && watch !== 'off') || !active || searching) return;
    const id = setInterval(() => {
      if (editing) return;
      load(rootDir);
      for (const dir of expanded) load(dir);
    }, POLL_MS);

    return () => clearInterval(id);
  }, [files, watch, active, searching, editing, expanded, rootDir, load]);

  const toggle = (dir: string) => {
    const next = new Set(expanded);

    if (next.has(dir)) next.delete(dir);
    else {
      next.add(dir);
      if (!listings.has(dir)) load(dir);
    }

    setExpanded(next);
  };

  // The open part of the tree, top to bottom, one row per line, plus an inline input for a new entry being named.
  const rows = useMemo(() => {
    const out: Row[] = [];

    const addDir = (dir: string, depth: number) => {
      if (editing?.kind !== 'rename' && editing?.dir === dir)
        out.push({path: dir, depth, editing: editing.kind});

      const listing = listings.get(dir);

      if (!Array.isArray(listing) || listing.length === 0) {
        let note = 'Empty';
        if (!listing) note = 'Loading…';
        else if ('error' in listing) note = listing.error;
        out.push({path: dir, depth, note});

        return;
      }

      for (const entry of listing) {
        const path = join(dir, entry.name);
        out.push({path, depth, entry});
        if (entry.dir && expanded.has(path)) addDir(path, depth + 1);
      }
    };

    addDir(rootDir, 0);

    return out;
  }, [listings, expanded, rootDir, editing]);

  const entryRows = useMemo(
    () =>
      rows.filter((r): r is Extract<Row, {entry: DirEntry}> => 'entry' in r),
    [rows],
  );

  useEffect(() => {
    const path = scrollTo.current;
    if (!path || !active || !treeRef.current) return;
    const index = rows.findIndex(r => 'entry' in r && r.path === path);
    if (index < 0) return;
    scrollRowIntoView(treeRef.current, index, ROW_HEIGHT);
    scrollTo.current = null;
  });

  useEffect(() => {
    if (cursor) rowRefs.current.get(cursor)?.focus();
  }, [cursor]);

  const startNew = (kind: 'new-file' | 'new-folder', dir: string) => {
    if (dir !== rootDir && !expanded.has(dir)) {
      setExpanded(prev => new Set([...prev, dir]));
      if (!listings.has(dir)) load(dir);
    }

    submittedRef.current = false;
    setDraft('');
    setEditing({kind, dir});
  };

  const startRename = (path: string) => {
    submittedRef.current = false;
    setDraft(nameOf(path));
    setEditing({kind: 'rename', path});
  };

  const commitEdit = () => {
    if (submittedRef.current || !editing) return;
    submittedRef.current = true;
    const e = editing;
    const name = draft.trim();
    setEditing(null);
    if (!name) return;

    (async () => {
      try {
        if (e.kind === 'rename') {
          if (name === nameOf(e.path)) return;
          await host.renamePath(e.path, name);
          load(parentOf(e.path));
        } else {
          const path = join(e.dir, name);
          await host.createEntry(
            path,
            e.kind === 'new-folder' ? 'folder' : 'file',
          );

          load(e.dir);
          if (e.kind === 'new-folder')
            setExpanded(prev => new Set([...prev, path]));
        }
      } catch (err) {
        notify((err as Error).message, 'error');
      }
    })();
  };

  const cancelEdit = () => {
    submittedRef.current = true;
    setEditing(null);
  };

  const deleteRow = async (path: string) => {
    if (!local() && !confirm("Delete this? This can't be undone.")) return;

    try {
      await host.deletePath(path);
      load(parentOf(path));
      setExpanded(prev => {
        if (!prev.has(path)) return prev;
        const next = new Set(prev);
        next.delete(path);

        return next;
      });
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  };

  const duplicateRow = async (path: string) => {
    try {
      const dup = await host.duplicatePath(path);
      load(parentOf(dup));
      startRename(dup);
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  };

  const moveRow = async (source: string, targetDir: string) => {
    const dest = join(targetDir, nameOf(source));

    try {
      await host.renamePath(source, dest);
      load(parentOf(source));
      load(targetDir);
      if (targetDir !== rootDir && !expanded.has(targetDir))
        setExpanded(prev => new Set([...prev, targetDir]));
      setCursor(dest);
      scrollTo.current = dest;
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  };

  const onTreeKeyDown = (e: KeyboardEvent) => {
    if (editing) return;
    const idx = entryRows.findIndex(r => r.path === cursor);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = entryRows[idx + 1] ?? entryRows[0];
      if (next) setCursor(next.path);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev =
        idx > 0 ? entryRows[idx - 1] : entryRows[entryRows.length - 1];

      if (prev) setCursor(prev.path);
    } else if (e.key === 'ArrowRight') {
      const row = entryRows[idx];
      if (!row) return;
      e.preventDefault();

      if (row.entry.dir) {
        if (!expanded.has(row.path)) toggle(row.path);
        else {
          const next = entryRows[idx + 1];
          if (next && next.depth > row.depth) setCursor(next.path);
        }
      }
    } else if (e.key === 'ArrowLeft') {
      const row = entryRows[idx];
      if (!row) return;
      e.preventDefault();

      if (row.entry.dir && expanded.has(row.path)) toggle(row.path);
      else if (row.path.includes('/')) setCursor(parentOf(row.path));
    } else if (e.key === 'Enter') {
      const row = entryRows[idx];
      if (!row) return;
      e.preventDefault();
      if (row.entry.dir) toggle(row.path);
      else onSelect(row.path);
    }
  };

  const editInput = (
    <input
      autoFocus
      value={draft}
      onChange={e => setDraft(e.target.value)}
      onBlur={commitEdit}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') cancelEdit();
        e.stopPropagation();
      }}
      className="h-6 min-w-0 flex-1 rounded-(--radius-xs) border border-hairline-strong bg-surface px-1 type-small text-ink outline-3 outline-focus-ring outline-solid"
    />
  );

  const renderRow = (row: Row) => {
    if ('note' in row) return <Note depth={row.depth}>{row.note}</Note>;

    if ('editing' in row) {
      const Icon = row.editing === 'new-folder' ? FolderIcon : FileIcon;

      return (
        <div
          style={{paddingLeft: 8 + row.depth * 12}}
          className="flex h-full items-center gap-1.5 pr-2"
        >
          <Icon size={14} className="ml-[18px] shrink-0 text-muted-ink" />
          {editInput}
        </div>
      );
    }

    const {path, depth, entry: e} = row;
    const open = expanded.has(path);

    if (editing?.kind === 'rename' && editing.path === path)
      return (
        <div
          style={{paddingLeft: 8 + depth * 12}}
          className="flex h-full items-center gap-1.5 pr-2"
        >
          {e.dir ? (
            open ? (
              <FolderOpenIcon size={14} className="shrink-0 text-muted-ink" />
            ) : (
              <FolderIcon size={14} className="shrink-0 text-muted-ink" />
            )
          ) : (
            <FileIcon size={14} className="ml-[18px] shrink-0 text-muted-ink" />
          )}
          {editInput}
        </div>
      );

    const newDir = e.dir ? path : parentOf(path);

    return (
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <button
              type="button"
              title={path}
              ref={el => {
                if (el) rowRefs.current.set(path, el);
                else rowRefs.current.delete(path);
              }}
              onClick={() => {
                setCursor(path);
                if (e.dir) toggle(path);
                else onSelect(path);
              }}
              draggable
              onDragStart={(ev: DragEvent) => {
                ev.dataTransfer.effectAllowed = 'move';
                ev.dataTransfer.setData(DRAG_TYPE, path);
                setDragging(path);
              }}
              onDragEnd={() => {
                setDragging(null);
                setDropTarget(null);
              }}
              onDragOver={(ev: DragEvent) => {
                if (!e.dir || !dragging || !canDropOn(dragging, path)) return;
                ev.preventDefault();
                ev.dataTransfer.dropEffect = 'move';
                setDropTarget(path);
              }}
              onDragLeave={() =>
                setDropTarget(prev => (prev === path ? null : prev))
              }
              onDrop={(ev: DragEvent) => {
                ev.preventDefault();
                ev.stopPropagation();
                const source = dragging;
                setDragging(null);
                setDropTarget(null);
                if (e.dir && source && canDropOn(source, path))
                  moveRow(source, path);
              }}
              style={{paddingLeft: 8 + depth * 12}}
              className={cn(
                'flex h-full w-full cursor-pointer items-center gap-1.5 rounded-(--radius-sm) pr-2 text-left type-small text-body-strong transition-colors duration-(--duration-fast) hover:bg-surface-card',
                path === selected && 'bg-surface text-ink hover:bg-surface',
                path === dropTarget &&
                  'outline-2 outline-focus-ring outline-solid',
              )}
            />
          }
        >
          {e.dir ? (
            <>
              <ChevronRightIcon
                size={12}
                className={cn(
                  'shrink-0 text-muted-soft transition-transform',
                  open && 'rotate-90',
                )}
              />
              {open ? (
                <FolderOpenIcon size={14} className="shrink-0 text-muted-ink" />
              ) : (
                <FolderIcon size={14} className="shrink-0 text-muted-ink" />
              )}
            </>
          ) : (
            <FileIcon size={14} className="ml-[18px] shrink-0 text-muted-ink" />
          )}
          <span className="min-w-0 flex-1 truncate">{e.name}</span>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <RowMenuContent
            canReveal={!!local()}
            onNewFile={() => startNew('new-file', newDir)}
            onNewFolder={() => startNew('new-folder', newDir)}
            onCopyPath={() => navigator.clipboard.writeText(path)}
            onCopyRelativePath={() =>
              navigator.clipboard.writeText(relOf(path))
            }
            onReveal={() =>
              local()
                ?.openFile(path, 'reveal')
                .catch(err => notify((err as Error).message, 'error'))
            }
            onRename={() => startRename(path)}
            onDuplicate={() => duplicateRow(path)}
            onDelete={() => deleteRow(path)}
          />
        </ContextMenuContent>
      </ContextMenu>
    );
  };

  if (searching)
    return (
      <ContentSearch
        focusSignal={focusSignal}
        onOpen={onSelect}
        onClose={() => setSearching(false)}
      />
    );

  return (
    <>
      <div className="flex shrink-0 items-center pr-3">
        <SidebarSection className="mx-2 flex-1">
          {single ?? 'Files'}
        </SidebarSection>
        <SidebarAction
          aria-label="Collapse all"
          title="Collapse all"
          onClick={() => setExpanded(new Set())}
        >
          <ChevronsDownUpIcon size={13} />
        </SidebarAction>
        <SidebarAction
          aria-label="Reload files"
          title="Reload"
          onClick={reload}
        >
          <RotateCwIcon size={13} />
        </SidebarAction>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarAction aria-label="Explorer options" title="More" />
            }
          >
            <EllipsisIcon size={13} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuCheckboxItem
              checked={showDotfiles}
              onCheckedChange={toggleDotfiles}
            >
              Show dotfiles
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              checked={showIgnored}
              onCheckedChange={toggleIgnored}
            >
              Show git-ignored files
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <SidebarScroll
        role="tree"
        onKeyDown={onTreeKeyDown}
        onDragOver={ev => {
          if (!dragging || !single) return;
          ev.preventDefault();
          ev.dataTransfer.dropEffect = 'move';
        }}
        onDrop={ev => {
          if (!dragging || !single) return;
          ev.preventDefault();
          const source = dragging;
          setDragging(null);
          if (canDropOn(source, rootDir)) moveRow(source, rootDir);
        }}
      >
        <div ref={treeRef}>
          <VirtualRows
            rows={rows}
            rowHeight={ROW_HEIGHT}
            rowKey={r =>
              'entry' in r
                ? r.path
                : 'note' in r
                  ? `note:${r.path}`
                  : `new:${r.path}`
            }
            renderRow={renderRow}
          />
        </div>
      </SidebarScroll>
    </>
  );
}

function Note({depth, children}: {depth: number; children: React.ReactNode}) {
  return (
    <p
      style={{paddingLeft: 26 + depth * 12}}
      className="flex h-full items-center pr-2 type-caption text-muted-soft"
    >
      {children}
    </p>
  );
}
