import type {CreateWorktreeInput} from '@n8n-loop/protocol/host-api/inputs';
import type {BranchChoice, Placement} from '@n8n-loop/protocol/host-api/types';
import {
  CloudDownloadIcon,
  FolderGit2Icon,
  GitBranchIcon,
  GitBranchPlusIcon,
} from 'lucide-react';
import {
  Fragment,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {SpinnerIcon} from '@/components/icons';
import {
  CommandFooter,
  CommandItem,
  CommandLabel,
  CommandMeta,
  CommandNote,
  CommandSearch,
} from '@/components/ui/command';
import {Dialog, DialogContent} from '@/components/ui/dialog';
import {
  paletteContentClass,
  paletteFooterClass,
  paletteItemClass,
  paletteOverlayClass,
} from '@/features/command-palette/command-palette';
import {host} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';

type Fetch = 'fetching' | 'done' | 'failed';

/** Fetches the remotes once, when the dialog opens, so branches pushed since the last fetch show up. */
function useFetch(projectId: string, placement: Placement): Fetch {
  const [state, setState] = useState<Fetch>('fetching');
  useEffect(() => {
    let live = true;
    host
      .fetchBranches(projectId, placement)
      .catch(() => false)
      .then(ok => live && setState(ok ? 'done' : 'failed'));

    return () => {
      live = false;
    };
  }, [projectId, placement]);

  return state;
}

/**
 * Every branch, read once when the dialog opens and again once the fetch is over. Typing filters this list rather than
 * asking git again: in a repository with thousands of branches each read takes a noticeable moment.
 */
function useBranches(
  projectId: string,
  placement: Placement,
  fetched: Fetch,
): BranchChoice[] | null {
  const [branches, setBranches] = useState<BranchChoice[] | null>(null);
  useEffect(() => {
    let live = true;
    host
      .listBranches(projectId, '', placement)
      .then(list => live && setBranches(list))
      .catch(() => live && setBranches(b => b ?? []));

    return () => {
      live = false;
    };
  }, [projectId, placement, fetched]);

  return branches;
}

/** Rows shown of each kind, local and remote-only, so a long list stays quick to draw; typing narrows it. */
const SHOWN = 60;

/** The free branches whose name has `query` in it, at most `SHOWN` local and `SHOWN` remote-only ones. */
function filter(all: Branch[], query: string): Branch[] {
  const q = query.toLowerCase();
  const counts = {local: 0, remote: 0};

  return all.filter(b => {
    if (b.taken) return false;
    if (q && !b.name.toLowerCase().includes(q)) return false;
    const kind = b.remote ? 'remote' : 'local';

    return counts[kind]++ < SHOWN;
  });
}

/** One branch as the dialog shows it: a remote one goes by its plain name, as the local branch it will become. */
interface Branch {
  /** Shown, and the local branch's name: `feat/x` for `origin/feat/x`. */
  name: string;
  /** The remote it's only on, e.g. `origin`; null for a local branch. */
  remote: string | null;
  /** What git is given: the local branch, or the remote ref a local one is made to track. */
  ref: string;
  committedAt: number;
  /** Why it can't get a worktree, e.g. "in Local". */
  taken: string | null;
  isDefault: boolean;
  /** Where it's checked out, when a worktree n8n Loop doesn't track has it: picking it adds that worktree as it is. */
  path: string | null;
}

/**
 * One row per branch name: a local branch hides its remote twin (the host marks the twin taken), a remote-only one
 * drops its remote's prefix, and merge-queue branches are left out. Local ones first, default leading, then newest.
 */
function merge(list: BranchChoice[]): Branch[] {
  const seen = new Set<string>();
  const out: Branch[] = [];

  for (const b of list) {
    if (b.kind === 'remote' && b.taken) continue;
    if (b.name.includes('gh-readonly-queue/')) continue;
    const slash = b.name.indexOf('/');
    const remote = b.kind === 'remote' ? b.name.slice(0, slash) : null;
    const name = remote ? b.name.slice(slash + 1) : b.name;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({
      name,
      remote,
      ref: b.name,
      committedAt: b.committedAt,
      taken: b.kind === 'local' ? b.taken : null,
      isDefault: b.isDefault,
      path: b.worktreePath ?? null,
    });
  }

  return out.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      Number(b.isDefault) - Number(a.isDefault) ||
      b.committedAt - a.committedAt,
  );
}

/** Local branches first, then the worktrees on disk, then the ones only on a remote. */
const rank = (b: Branch) => (b.remote ? 2 : b.path ? 1 : 0);

/** A path with the home folder shown as `~`. */
const tildify = (path: string) =>
  path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');

type Row = {kind: 'create'; name: string} | {kind: 'branch'; branch: Branch};

/**
 * Starts a worktree, in the command palette's look: pick a branch, or type a name to make a new one from Local's
 * branch. A branch only on the remote shows as the local branch it becomes, which is made to track it.
 */
export function NewWorktreeDialog({
  projectId,
  placement = 'local',
  current,
  onClose,
  onCreate,
}: {
  projectId: string;
  /** The machine it's made on: this computer, or the project's cloud machine. */
  placement?: Placement;
  /** Local's branch, which a new branch starts from. */
  current: string | null;
  onClose: () => void;
  /** Starts making it. The dialog closes at once: making a worktree can take a while, so its progress is a notice. */
  onCreate: (input: CreateWorktreeInput) => void;
}): ReactNode {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  const fetched = useFetch(projectId, placement);
  const found = useBranches(projectId, placement, fetched);
  const all = useMemo(() => merge(found ?? []), [found]);
  const matches = useMemo(() => filter(all, query.trim()), [all, query]);

  // Always start new worktrees from origin/<default> so they begin from the latest default branch, regardless of what
  // Local has checked out (falling back to the local default branch, then current when offline or without a remote).
  const createFrom = useMemo(() => {
    if (!found) return current;
    const def = found.find(b => b.kind === 'local' && b.isDefault)?.name;

    if (def) {
      const remoteRef = `origin/${def}`;

      if (found.some(b => b.kind === 'remote' && b.name === remoteRef)) {
        return remoteRef;
      }

      return def;
    }

    return current;
  }, [current, found]);

  // Spaces become dashes, since a branch name can't have them.
  const name = query.trim().replace(/\s+/g, '-');
  const same = all.find(b => b.name === name);
  const rows: Row[] = [
    ...matches.map(b => ({kind: 'branch' as const, branch: b})),
    ...(name && !same ? [{kind: 'create' as const, name}] : []),
  ];

  // Rows arrive as the search returns, so the highlight stays within them.
  const at = Math.min(active, Math.max(rows.length - 1, 0));
  const row = rows[at];

  useEffect(() => {
    list.current
      ?.querySelector(`[data-index="${at}"]`)
      ?.scrollIntoView({block: 'nearest'});
  }, [at]);

  const choose = (r: Row | undefined) => {
    if (!r) return;
    onCreate(
      r.kind === 'create'
        ? {branch: r.name, placement}
        : r.branch.path
          ? {adopt: r.branch.path, placement}
          : {existing: r.branch.ref, placement},
    );

    onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const n = rows.length;

    if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) {
      e.preventDefault();
      setActive(n ? (at + 1) % n : 0);
    } else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) {
      e.preventDefault();
      setActive(n ? (at - 1 + n) % n : 0);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(row);
    }
  };

  // A branch that's checked out somewhere already can't get a worktree; say so when it's the one typed.
  let empty: ReactNode = 'No branches yet';
  if (!found) empty = 'Loading branches…';
  else if (same?.taken) empty = `${same.name} is already open ${same.taken}`;
  else if (query.trim()) empty = 'No matches';

  const meta = (r: Row) => {
    if (r.kind === 'create') return createFrom && `from ${createFrom}`;

    if (r.branch.path) return tildify(r.branch.path);

    return r.branch.isDefault ? 'default' : relativeTime(r.branch.committedAt);
  };

  // Local branches and ones only on a remote are listed under their own labels.
  const group = (r: Row | undefined) => {
    if (r?.kind !== 'branch') return null;
    if (r.branch.path) return 'Worktrees on disk';
    if (r.branch.remote) return `On ${r.branch.remote}`;

    return query.trim() ? 'Branches' : 'Recent branches';
  };

  const icon = (r: Row) => {
    if (r.kind === 'create') return <GitBranchPlusIcon />;
    if (r.branch.path) return <FolderGit2Icon />;

    return r.branch.remote ? <CloudDownloadIcon /> : <GitBranchIcon />;
  };

  const enter =
    row?.kind === 'create'
      ? 'Create'
      : row?.branch.path
        ? 'Add to sidebar'
        : 'Open';

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent
        flush
        showCloseButton={false}
        overlayClassName={paletteOverlayClass}
        className={paletteContentClass}
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-1.5 px-3 pt-2.5 text-xs text-muted-ink">
          <span className="flex-1">
            {placement === 'cloud' ? 'New cloud worktree' : 'New worktree'}
          </span>
          {fetched === 'fetching' && (
            <>
              <SpinnerIcon size={11} />
              Checking origin…
            </>
          )}
          {fetched === 'failed' && 'Couldn’t reach origin'}
        </div>
        <CommandSearch
          autoFocus
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setActive(0);
          }}
          placeholder="Find a branch, or name a new one…"
        />
        {/* No scrollbar track, as in the palette. */}
        <div
          ref={list}
          className="max-h-90 overflow-y-auto p-1 [&::-webkit-scrollbar]:w-0"
        >
          {rows.length === 0 && <CommandNote>{empty}</CommandNote>}
          {rows.map((r, i) => {
            const label = group(r);

            return (
              <Fragment key={r.kind === 'create' ? 'create' : r.branch.ref}>
                {label && label !== group(rows[i - 1]) && (
                  <CommandLabel>{label}</CommandLabel>
                )}
                <CommandItem
                  data-index={i}
                  active={i === at}
                  className={paletteItemClass}
                  onMouseMove={() => setActive(i)}
                  onClick={() => choose(r)}
                >
                  {icon(r)}
                  <span className="min-w-0 flex-1 truncate text-left">
                    {r.kind === 'create' ? (
                      <>
                        Create <span className="font-medium">{r.name}</span>
                      </>
                    ) : (
                      r.branch.name
                    )}
                  </span>
                  <CommandMeta>{meta(r)}</CommandMeta>
                </CommandItem>
              </Fragment>
            );
          })}
        </div>
        <CommandFooter
          className={paletteFooterClass}
          keys={[
            ['↑↓', 'Navigate'],
            ...(row ? [['↵', enter] as [string, ReactNode]] : []),
            ['esc', 'Close'],
          ]}
        />
      </DialogContent>
    </Dialog>
  );
}
