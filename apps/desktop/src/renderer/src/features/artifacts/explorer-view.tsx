import type {DirEntry} from '@n8n-loop/protocol/host-api/artifacts';
import {cn} from 'cn';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  FolderOpenIcon,
  RotateCwIcon,
  XIcon,
} from 'lucide-react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';

import {
  SidebarAction,
  SidebarFrame,
  SidebarNav,
  SidebarScroll,
  SidebarSection,
  SidebarTop,
} from '@/features/sidebar';
import {host} from '@/lib/host';

import {FileView} from './file-view';
import {ArtifactIcon} from './parts';
import type {ExplorerReveal} from './use-explorer-tab';

/** A folder's entries once read, an error, or undefined while it loads. */
type Listing = DirEntry[] | {error: string} | undefined;

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/**
 * The project's files, IDE-style: the sidebar turns into a folder tree and the page shows the file picked there. Paths
 * are "folder-name/rest", which readFile and listDir both understand.
 */
export function ExplorerView({
  active,
  reveal,
  sidebarHost,
  onBack,
  onClose,
}: {
  active: boolean;
  /** A file to pick, with its folders opened down to it in the tree. */
  reveal?: ExplorerReveal | null;
  /** The app's sidebar to put the tree over, or null when it's hidden and the tree takes the view's left edge. */
  sidebarHost: HTMLElement | null;
  onBack: () => void;
  onClose: () => void;
}) {
  const [listings, setListings] = useState<ReadonlyMap<string, Listing>>(
    new Map(),
  );

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback((dir: string) => {
    host.listDir(dir).then(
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

  // Revealing a file: open each folder above it, pick it, and scroll it into view once its row is drawn.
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
    setSelected(revealPath);
    scrollTo.current = revealPath;
  }, [revealPath, reveal?.n, load]);

  useEffect(() => {
    const path = scrollTo.current;
    if (!path || !active) return;
    const row = [
      ...(treeRef.current?.querySelectorAll<HTMLElement>('[data-path]') ?? []),
    ].find(el => el.dataset.path === path);

    if (!row) return;
    row.scrollIntoView({block: 'nearest'});
    scrollTo.current = null;
  });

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

  const renderDir = (dir: string, depth: number): React.ReactNode => {
    const listing = listings.get(dir);
    if (!listing) return <Note depth={depth}>Loading…</Note>;
    if (!Array.isArray(listing))
      return <Note depth={depth}>{listing.error}</Note>;
    if (listing.length === 0) return <Note depth={depth}>Empty</Note>;

    return listing.map(e => {
      const path = join(dir, e.name);
      const open = expanded.has(path);

      return (
        <div key={path}>
          <button
            type="button"
            title={path}
            data-path={path}
            onClick={() => (e.dir ? toggle(path) : setSelected(path))}
            style={{paddingLeft: 8 + depth * 12}}
            className={cn(
              'flex h-[26px] w-full cursor-pointer items-center gap-1.5 rounded-(--radius-sm) pr-2 text-left type-small text-body-strong transition-colors duration-(--duration-fast) hover:bg-surface-card',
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
                  <FolderOpenIcon
                    size={14}
                    className="shrink-0 text-muted-ink"
                  />
                ) : (
                  <FolderIcon size={14} className="shrink-0 text-muted-ink" />
                )}
              </>
            ) : (
              <FileIcon
                size={14}
                className="ml-[18px] shrink-0 text-muted-ink"
              />
            )}
            <span className="min-w-0 flex-1 truncate">{e.name}</span>
          </button>
          {e.dir && open && renderDir(path, depth + 1)}
        </div>
      );
    });
  };

  const tree = (
    <>
      <div className="shrink-0 px-2 pb-2">
        <SidebarNav onClick={onBack}>
          <ChevronLeftIcon size={14} />
          Back to chat
        </SidebarNav>
      </div>
      <div className="flex shrink-0 items-center pr-3">
        <SidebarSection className="mx-2 flex-1">
          {single ?? 'Files'}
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
          {top !== undefined && !Array.isArray(top) ? (
            <Note depth={0}>{top.error}</Note>
          ) : (
            renderDir(rootDir, 0)
          )}
        </div>
      </SidebarScroll>
    </>
  );

  return (
    <div className="absolute inset-0 flex bg-surface-soft">
      {sidebarHost ? (
        active &&
        createPortal(
          <SidebarFrame className="animate-in duration-150 fade-in-0">
            <SidebarTop />
            {tree}
          </SidebarFrame>,
          sidebarHost,
        )
      ) : (
        <aside className="flex w-[248px] shrink-0 flex-col border-r border-hairline-soft pt-3 [background:var(--color-canvas)]">
          {tree}
        </aside>
      )}
      <div className="relative min-w-0 flex-1">
        {selected ? (
          <FileView
            key={selected}
            tab={{
              kind: 'file',
              id: `explorer:${selected}`,
              path: selected,
              title: selected.split('/').at(-1) ?? selected,
            }}
            active={active}
            onBack={onBack}
            onClose={onClose}
          />
        ) : (
          <div
            tabIndex={-1}
            onKeyDown={e => e.key === 'Escape' && onBack()}
            className="flex size-full flex-col items-center justify-center gap-2 text-center type-small text-muted-ink outline-none"
          >
            <ArtifactIcon kind="explorer" size={20} />
            Pick a file in the sidebar to open it.
          </div>
        )}
        {!selected && (
          <button
            type="button"
            aria-label="Close tab"
            title="Close tab"
            onClick={onClose}
            className="absolute top-2 right-4 flex size-7 cursor-pointer items-center justify-center rounded-(--radius-sm) text-muted-ink hover:bg-surface-card hover:text-ink"
          >
            <XIcon size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

function Note({depth, children}: {depth: number; children: React.ReactNode}) {
  return (
    <p
      style={{paddingLeft: 26 + depth * 12}}
      className="py-1 pr-2 type-caption text-muted-soft"
    >
      {children}
    </p>
  );
}
