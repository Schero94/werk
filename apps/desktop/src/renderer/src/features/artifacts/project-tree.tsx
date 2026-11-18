import type {DirEntry} from '@n8n-loop/protocol/host-api/artifacts';
import {cn} from 'cn';
import {
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  FolderOpenIcon,
  RotateCwIcon,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';

import {scrollRowIntoView, VirtualRows} from '@/components/virtual-rows';
import {SidebarAction, SidebarScroll, SidebarSection} from '@/features/sidebar';
import {host} from '@/lib/host';

/** A folder's entries once read, an error, or undefined while it loads. */
type Listing = DirEntry[] | {error: string} | undefined;

/** A line of the tree: a file or folder, or a note standing in for a folder's entries while they load, when there are none, or when they can't be read. */
type Row =
  | {path: string; depth: number; entry: DirEntry}
  | {path: string; depth: number; note: string};

/** Every row is this tall, so the tree can draw only the rows in view. */
const ROW_HEIGHT = 26;

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/**
 * The project's folders as a tree, each folder read when it's opened. A revealed file or folder has its folders opened
 * down to it and is scrolled to. Paths are "folder-name/rest", which readFile and listDir both understand.
 */
export function ProjectTree({
  active,
  reveal,
  selected,
  onSelect,
  source,
}: {
  /** Lists some other folder than the open project's, with the heading to show over it. */
  source?: {title: string; list: (dir: string) => Promise<DirEntry[]>};
  /** Whether the tree is on screen, so a revealed file can be scrolled to. */
  active: boolean;
  /** n changes on each request, so the same path can be revealed again. */
  reveal?: {path: string; n: number} | null;
  selected: string | null;
  /** A file was clicked. */
  onSelect: (path: string) => void;
}) {
  const [listings, setListings] = useState<ReadonlyMap<string, Listing>>(
    new Map(),
  );

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  const list = source?.list;
  const load = useCallback(
    (dir: string) => {
      (list ? list(dir) : host.listDir(dir)).then(
        entries => setListings(prev => new Map(prev).set(dir, entries)),
        (err: Error) =>
          setListings(prev => new Map(prev).set(dir, {error: err.message})),
      );
    },
    [list],
  );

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

  const toggle = (dir: string) => {
    const next = new Set(expanded);

    if (next.has(dir)) next.delete(dir);
    else {
      next.add(dir);
      if (!listings.has(dir)) load(dir);
    }

    setExpanded(next);
  };

  // The open part of the tree, top to bottom, one row per line.
  const rows = useMemo(() => {
    const out: Row[] = [];

    const addDir = (dir: string, depth: number) => {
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
  }, [listings, expanded, rootDir]);

  useEffect(() => {
    const path = scrollTo.current;
    if (!path || !active || !treeRef.current) return;
    const index = rows.findIndex(r => 'entry' in r && r.path === path);
    if (index < 0) return;
    scrollRowIntoView(treeRef.current, index, ROW_HEIGHT);
    scrollTo.current = null;
  });

  const renderRow = (row: Row) => {
    if ('note' in row) return <Note depth={row.depth}>{row.note}</Note>;
    const {path, depth, entry: e} = row;
    const open = expanded.has(path);

    return (
      <button
        type="button"
        title={path}
        onClick={() => (e.dir ? toggle(path) : onSelect(path))}
        style={{paddingLeft: 8 + depth * 12}}
        className={cn(
          'flex h-full w-full cursor-pointer items-center gap-1.5 rounded-(--radius-sm) pr-2 text-left type-small text-body-strong transition-colors duration-(--duration-fast) hover:bg-surface-card',
          path === selected && 'bg-surface text-ink hover:bg-surface',
        )}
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
      </button>
    );
  };

  return (
    <>
      <div className="flex shrink-0 items-center pr-3">
        <SidebarSection className="mx-2 flex-1">
          {source?.title ?? single ?? 'Files'}
        </SidebarSection>
        <SidebarAction
          aria-label="Reload files"
          title="Reload"
          onClick={reload}
        >
          <RotateCwIcon size={13} />
        </SidebarAction>
      </div>
      <SidebarScroll role="tree">
        <div ref={treeRef}>
          <VirtualRows
            rows={rows}
            rowHeight={ROW_HEIGHT}
            rowKey={r => ('note' in r ? `note:${r.path}` : r.path)}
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
