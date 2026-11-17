import type {CreateWorktreeInput} from '@n8n-loop/protocol/host-api/inputs';
import type {BranchChoice, Placement} from '@n8n-loop/protocol/host-api/types';
import {
  CloudDownloadIcon,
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
import {ipcErrorMessage} from '@/lib/ipc-error';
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
 * The branches whose name has `query` in it, read again as it changes, a moment after typing stops, and once the
 * fetch is over.
 */
function useBranches(
  projectId: string,
  query: string,
  placement: Placement,
  fetched: Fetch,
): BranchChoice[] | null {
  const [branches, setBranches] = useState<BranchChoice[] | null>(null);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      host
        .listBranches(projectId, query, placement)
        .then(list => live && setBranches(list))
        .catch(() => live && setBranches([]));
    }, 150);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [projectId, query, placement, fetched]);

  return branches;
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
    });
  }

  return out.sort(
    (a, b) =>
      Number(Boolean(a.remote)) - Number(Boolean(b.remote)) ||
      Number(b.isDefault) - Number(a.isDefault) ||
      b.committedAt - a.committedAt,
  );
}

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
  /** Creates it; a failure is shown in the dialog, which stays open. */
  onCreate: (input: CreateWorktreeInput) => Promise<void>;
}): ReactNode {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const list = useRef<HTMLDivElement>(null);

  const fetched = useFetch(projectId, placement);
  const found = useBranches(projectId, query.trim(), placement, fetched);
  const matches = useMemo(() => merge(found ?? []), [found]);

  // Spaces become dashes, since a branch name can't have them.
  const name = query.trim().replace(/\s+/g, '-');
  const same = matches.find(b => b.name === name);
  const rows: Row[] = [
    ...matches
      .filter(b => !b.taken)
      .map(b => ({kind: 'branch' as const, branch: b})),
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

  const choose = async (r: Row | undefined) => {
    if (!r || pending) return;
    setPending(true);
    setError(null);

    try {
      await onCreate(
        r.kind === 'create'
          ? {branch: r.name, ...(current && {from: current}), placement}
          : {existing: r.branch.ref, placement},
      );

      onClose();
    } catch (err) {
      setError(ipcErrorMessage(err));
    } finally {
      setPending(false);
    }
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
      void choose(row);
    }
  };

  // A branch that's checked out somewhere already can't get a worktree; say so when it's the one typed.
  let empty: ReactNode = 'No branches yet';
  if (!found) empty = 'Loading branches…';
  else if (same?.taken) empty = `${same.name} is already open ${same.taken}`;
  else if (query.trim()) empty = 'No matches';

  const meta = (r: Row) => {
    if (r.kind === 'create') return current && `from ${current}`;

    return r.branch.isDefault ? 'default' : relativeTime(r.branch.committedAt);
  };

  // Local branches and ones only on a remote are listed under their own labels.
  const group = (r: Row | undefined) => {
    if (r?.kind !== 'branch') return null;
    if (r.branch.remote) return `On ${r.branch.remote}`;

    return query.trim() ? 'Branches' : 'Recent branches';
  };

  const icon = (r: Row) => {
    if (r.kind === 'create') return <GitBranchPlusIcon />;

    return r.branch.remote ? <CloudDownloadIcon /> : <GitBranchIcon />;
  };

  let enter: ReactNode = row?.kind === 'create' ? 'Create' : 'Open';
  if (pending) enter = <SpinnerIcon key="pending" size={11} />;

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
            setError(null);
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
                  onClick={() => void choose(r)}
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
          {error && <CommandNote className="text-danger">{error}</CommandNote>}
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
