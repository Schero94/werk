import type {DirEntry} from '@n8n-loop/protocol/host-api/artifacts';
import {cn} from 'cn';
import {
  ChevronRightIcon,
  FileIcon,
  FilePlusIcon,
  FolderIcon,
  FolderOpenIcon,
  PlusIcon,
  RotateCwIcon,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';

import {scrollRowIntoView} from '@/components/scroll-row-into-view';
import {Input} from '@/components/ui/input';
import {VirtualRows} from '@/components/virtual-rows';
import {SidebarAction, SidebarScroll, SidebarSection} from '@/features/sidebar';
import {host} from '@/lib/host';

/** A folder's entries once read, an error, or undefined while it loads. */
type Listing = DirEntry[] | {error: string} | undefined;

/**
 * A line of the tree: a file or folder, or a note standing in for a folder's entries while they load, when there are
 * none, or when they can't be read (or saying why a new file's name won't do), or the field naming a new file.
 */
type Row =
  | {path: string; depth: number; entry: DirEntry}
  | {path: string; depth: number; note: string; danger?: boolean}
  | {path: string; depth: number; input: true};

/** Every row is this tall, so the tree can draw only the rows in view. */
const ROW_HEIGHT = 26;

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/**
 * Why a new file's name can't be used in a folder, or null when it can. Slashes make the folders in between. Above a
 * project's several folders (`above`), a file has to go in one of them.
 */
function nameProblem(
  name: string,
  listing: Listing,
  above = false,
): string | null {
  const parts = name.split('/');
  if (name.startsWith('/') || parts.some(p => p === '..' || p === '.'))
    return 'Name a file inside this folder';
  if (parts.some(p => !p.trim()))
    return 'A name is missing between the slashes';
  if (name.includes('\\')) return 'Use / between folders';
  const there = Array.isArray(listing)
    ? listing.find(e => e.name === parts[0])
    : undefined;

  if (above && (parts.length === 1 || !there?.dir))
    return 'Start with one of the folders, as folder/name';
  if (there && parts.length === 1) return `${name} already exists here`;
  if (there && !there.dir) return `${there.name} is a file, not a folder`;

  return null;
}

/**
 * The project's folders as a tree, each folder read when it's opened. A revealed file or folder has its folders opened
 * down to it and is scrolled to. Paths are "folder-name/rest", which readFile and listDir both understand.
 */
export function ProjectTree({
  active,
  reveal,
  refresh,
  askNew,
  selected,
  onSelect,
  onCreate,
  onAskedNew,
}: {
  /** Whether the tree is on screen, so a revealed file can be scrolled to. */
  active: boolean;
  /** n changes on each request, so the same path can be revealed again; `open` opens a revealed folder too. */
  reveal?: {path: string; open?: boolean; n: number} | null;
  /** Changes when files were added, so the open folders are read again. */
  refresh?: number;
  /** A new file was asked for elsewhere (the palette): the name field opens as New file's does, once the tree is read. */
  askNew?: boolean;
  selected: string | null;
  /** A file was clicked. */
  onSelect: (path: string) => void;
  /**
   * A new file was named ("folder-name/rest"): open it as an unsaved tab. Returns why it can't be made (it exists
   * already), or null; without it the tree can't make files.
   */
  onCreate?: (path: string) => Promise<string | null>;
  /** The name field asked for with askNew is open. */
  onAskedNew?: () => void;
}) {
  const [listings, setListings] = useState<ReadonlyMap<string, Listing>>(
    new Map(),
  );

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  // A new file being named: the folder it goes in, what's typed, and whether Enter was pressed (problems show then).
  const [creating, setCreating] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [tried, setTried] = useState(false);
  /** Why the host wouldn't make the file, until the name changes. */
  const [refused, setRefused] = useState<string | null>(null);
  // Enter and then the blur when the new tab takes focus would both submit: once a name is sent, it's done until the
  // host refuses it or a new field opens.
  const submitting = useRef(false);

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

  // Revealing a path: open each folder above it, and scroll it into view once its row is drawn.
  const listingsRef = useRef(listings);
  useEffect(() => {
    listingsRef.current = listings;
  }, [listings]);

  const scrollTo = useRef<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const revealPath = reveal?.path;
  const revealOpen = Boolean(reveal?.open);
  useEffect(() => {
    if (!revealPath) return;
    const parts = revealPath.split('/').filter(Boolean);
    const dirs = parts
      .slice(0, revealOpen ? undefined : -1)
      .map((_, i) => parts.slice(0, i + 1).join('/'));

    setExpanded(prev => new Set([...prev, ...dirs]));
    for (const d of dirs) if (!listingsRef.current.has(d)) load(d);
    scrollTo.current = revealPath;
  }, [revealPath, revealOpen, reveal?.n, load]);

  // Files were added: read the open folders again, keeping what's shown until each new listing comes.
  useEffect(() => {
    if (!refresh) return;
    for (const dir of listingsRef.current.keys()) load(dir);
  }, [refresh, load]);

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

  /** Opens the name field at the top of a folder, opening the folder first. */
  const startCreate = (dir: string) => {
    if (dir !== rootDir) {
      setExpanded(prev => new Set([...prev, dir]));
      if (!listings.has(dir)) load(dir);
    }

    setCreating(dir);
    setName('');
    setTried(false);
    setRefused(null);
    submitting.current = false;
    scrollTo.current = `input:${dir}`;
  };

  const cancelCreate = () => setCreating(null);

  const typed = name.trim();
  const problem =
    creating !== null && typed
      ? (refused ??
        nameProblem(typed, listings.get(creating), creating === '' && !single))
      : null;

  const submit = () => {
    if (creating === null || !onCreate || submitting.current) return;
    if (!typed) return cancelCreate();
    setTried(true);
    if (problem) return;
    const dir = creating;
    submitting.current = true;
    void onCreate(join(dir, typed)).then(
      why => {
        if (!why) return setCreating(c => (c === dir ? null : c));
        submitting.current = false;
        setRefused(why);
      },
      (err: Error) => {
        submitting.current = false;
        setRefused(err.message);
      },
    );
  };

  // New file goes in the folder of the file shown, or at the top.
  const newFileDir = () => {
    const at = selected?.lastIndexOf('/') ?? -1;
    const dir = selected && at > 0 ? selected.slice(0, at) : rootDir;

    return dir === rootDir || dir.startsWith(`${rootDir}/`) || !rootDir
      ? dir
      : rootDir;
  };

  // Asked for from the palette, perhaps as the tree first shows: once it knows its top folder.
  const ready = top !== undefined && (!single || listings.has(single));
  useEffect(() => {
    if (!askNew || !ready) return;
    if (onCreate) startCreate(newFileDir());
    onAskedNew?.();
  });

  // The open part of the tree, top to bottom, one row per line.
  const rows = useMemo(() => {
    const out: Row[] = [];

    const addDir = (dir: string, depth: number) => {
      const listing = listings.get(dir);

      if (creating === dir) {
        out.push({path: dir, depth, input: true});
        if (tried && problem)
          out.push({path: dir, depth, note: problem, danger: true});
      }

      if (!Array.isArray(listing) || listing.length === 0) {
        // A folder being added to says nothing about being empty.
        if (creating === dir && listing) return;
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
  }, [listings, expanded, rootDir, creating, tried, problem]);

  useEffect(() => {
    const path = scrollTo.current;
    if (!path || !active || !treeRef.current) return;
    const index = rows.findIndex(r =>
      'input' in r
        ? `input:${r.path}` === path
        : 'entry' in r && r.path === path,
    );

    if (index < 0) return;
    scrollRowIntoView(treeRef.current, index, ROW_HEIGHT);
    scrollTo.current = null;
  });

  const renderRow = (row: Row) => {
    if ('input' in row)
      return (
        <NameField
          depth={row.depth}
          value={name}
          invalid={tried && !!problem}
          onChange={v => {
            setName(v);
            setTried(false);
            setRefused(null);
          }}
          onSubmit={submit}
          onCancel={cancelCreate}
          // Clicking away keeps a name that will do and drops an empty or unusable one, as an editor's tree does.
          onBlur={() => (typed && !problem ? submit() : cancelCreate())}
        />
      );
    if ('note' in row)
      return (
        <Note depth={row.depth} danger={row.danger}>
          {row.note}
        </Note>
      );
    const {path, depth, entry: e} = row;
    const open = expanded.has(path);

    return (
      <div className="group/tree relative h-full">
        <button
          type="button"
          title={path}
          onClick={() => (e.dir ? toggle(path) : onSelect(path))}
          style={{paddingLeft: 8 + depth * 12}}
          className={cn(
            'flex h-full w-full cursor-pointer items-center gap-1.5 rounded-(--radius-sm) pr-2 text-left type-small text-body-strong transition-colors duration-(--duration-fast) hover:bg-floor-hover',
            path === selected && 'bg-selected text-ink hover:bg-selected',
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
        {/* A folder's own New file, shown on hover or when its row has keyboard focus. */}
        {e.dir && onCreate && (
          <span className="absolute inset-y-0 right-1 hidden items-center group-hover/tree:flex group-has-[:focus-visible]/tree:flex">
            <SidebarAction
              aria-label={`New file in ${e.name}`}
              title="New file"
              onClick={() => startCreate(path)}
            >
              <PlusIcon size={13} />
            </SidebarAction>
          </span>
        )}
      </div>
    );
  };

  return (
    <>
      <div className="flex shrink-0 items-center gap-0.5 pr-3">
        <SidebarSection className="mx-2 flex-1">
          {single ?? 'Files'}
        </SidebarSection>
        {onCreate && (
          <SidebarAction
            aria-label="New file"
            title="New file"
            onClick={() => startCreate(newFileDir())}
          >
            <FilePlusIcon size={13} />
          </SidebarAction>
        )}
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
            rowKey={rowKey}
            renderRow={renderRow}
          />
        </div>
      </SidebarScroll>
    </>
  );
}

function rowKey(r: Row): string {
  if ('input' in r) return `input:${r.path}`;
  if ('note' in r) return `note:${r.path}${r.danger ? ':problem' : ''}`;

  return r.path;
}

/** The new file's name, typed in place of a row: Enter makes it, Escape (or leaving it empty) cancels. */
function NameField({
  depth,
  value,
  invalid,
  onChange,
  onSubmit,
  onCancel,
  onBlur,
}: {
  depth: number;
  value: string;
  invalid: boolean;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  onBlur: () => void;
}) {
  return (
    <div
      style={{paddingLeft: 8 + depth * 12}}
      className="flex h-full items-center gap-1.5 pr-1"
    >
      <FileIcon size={14} className="ml-[18px] shrink-0 text-muted-ink" />
      {/* Styled as a thread's title is when renamed in the sidebar. */}
      <Input
        autoFocus
        aria-label="New file name"
        placeholder="name.ts, or folder/name.ts"
        spellCheck={false}
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onSubmit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
        onBlur={onBlur}
        aria-invalid={invalid || undefined}
        // Input's md:text-sm is a variant, so it outranks type-small unless the size is restated at md.
        className="h-[22px] min-w-0 flex-1 rounded-(--radius-xs) border-hairline-strong bg-surface px-1 py-0 type-small text-ink outline-3 outline-focus-ring outline-solid placeholder:text-muted-soft focus-visible:border-hairline-strong aria-invalid:border-error-ink aria-invalid:outline-error-ink/25 md:text-(length:--text-small-size)"
      />
    </div>
  );
}

function Note({
  depth,
  danger,
  children,
}: {
  depth: number;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <p
      style={{paddingLeft: 26 + depth * 12}}
      className={cn(
        'flex h-full items-center pr-2 type-caption',
        danger ? 'text-error-ink' : 'text-muted-soft',
      )}
    >
      {children}
    </p>
  );
}
