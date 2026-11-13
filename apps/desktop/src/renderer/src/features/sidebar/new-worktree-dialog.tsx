import type {CreateWorktreeInput} from '@n8n-loop/protocol/host-api/inputs';
import type {BranchChoice, Placement} from '@n8n-loop/protocol/host-api/types';
import {
  CircleAlertIcon,
  CloudIcon,
  GitBranchIcon,
  SearchIcon,
} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';

import {CheckIcon, SpinnerIcon} from '@/components/icons';
import {SearchSelect, type SearchSelectGroup} from '@/components/search-select';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Button} from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogField,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {relativeTime} from '@/lib/relative-time';
import {cn} from '@/lib/utils';

type Mode = 'new' | 'existing';

/** The branches whose name has `query` in it, read again as it changes, a moment after typing stops. */
function useBranches(
  projectId: string,
  query: string,
  placement: Placement,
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
  }, [projectId, query, placement]);

  return branches;
}

/**
 * Starts a worktree: on a new branch, named here and cut from any branch, or on an existing one, local or remote. A
 * remote branch gets a local branch of the same name that tracks it.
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
  /** Local's branch, which a new branch starts from unless another is picked. */
  current: string | null;
  onClose: () => void;
  /** Creates it; a failure is shown in the dialog, which stays open. */
  onCreate: (input: CreateWorktreeInput) => Promise<void>;
}) {
  const [mode, setMode] = useState<Mode>('new');
  const [name, setName] = useState('');
  const [from, setFrom] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const starts = useBranches(projectId, '', placement);
  const matches = useBranches(projectId, query, placement);
  const main = placement === 'cloud' ? 'Cloud' : 'Local';

  const start = from ?? current ?? starts?.find(b => b.isDefault)?.name ?? '';
  const startGroups = useMemo<SearchSelectGroup[]>(() => {
    const option = (b: BranchChoice) => ({
      value: b.name,
      label: b.name,
      icon: b.kind === 'local' ? <GitBranchIcon /> : <CloudIcon />,
      meta: b.isDefault ? 'default' : undefined,
    });

    const list = starts ?? [];

    return [
      {
        label: 'Local branches',
        options: list.filter(b => b.kind === 'local').map(option),
      },
      {
        label: 'Remote branches',
        options: list.filter(b => b.kind === 'remote').map(option),
      },
    ].filter(g => g.options.length > 0);
  }, [starts]);

  const choice = matches?.find(b => b.name === picked) ?? null;
  const valid =
    mode === 'new' ? name.trim().length > 0 : !!choice && !choice.taken;

  const submit = async () => {
    if (!valid || pending) return;
    setPending(true);
    setError(null);

    try {
      await onCreate(
        mode === 'new'
          ? {branch: name.trim(), ...(start && {from: start}), placement}
          : {existing: choice!.name, placement},
      );

      onClose();
    } catch (err) {
      setError(ipcErrorMessage(err));
    } finally {
      setPending(false);
    }
  };

  const tab = (id: Mode, label: string) => (
    <button
      type="button"
      aria-pressed={mode === id}
      onClick={() => {
        setMode(id);
        setError(null);
      }}
      className={cn(
        'cursor-pointer rounded-(--radius-xs) px-2 py-0.5 type-small transition-colors',
        mode === id
          ? 'bg-surface-card text-ink'
          : 'text-muted-ink hover:text-ink',
      )}
    >
      {label}
    </button>
  );

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent flush className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={e => {
            e.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {placement === 'cloud' ? 'New cloud worktree' : 'New worktree'}
            </DialogTitle>
            <DialogDescription>
              {placement === 'cloud'
                ? 'Another checkout of the repo on its own branch, on the cloud machine. Cloud stays as it is.'
                : 'Another checkout of the repo on its own branch, so threads can work in parallel. Local stays as it is.'}
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-1 px-4 pt-3 pb-2.5">
            {tab('new', 'New branch')}
            {tab('existing', 'Existing branch')}
          </div>
          {mode === 'new' ? (
            <>
              <DialogField
                icon={<GitBranchIcon />}
                autoFocus
                aria-label="Branch name"
                value={name}
                placeholder="Branch name, e.g. feat/my-change"
                onChange={e => setName(e.target.value)}
              />
              <div className="px-5 py-3 type-small text-muted-ink">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0">from</span>
                  <SearchSelect
                    className="h-6 w-auto max-w-72 min-w-0 gap-1 rounded-(--radius-xs) border-0 bg-surface-card px-2 type-small text-ink shadow-none hover:bg-hairline-soft"
                    value={start}
                    onValueChange={setFrom}
                    groups={startGroups}
                    placeholder={starts ? 'Pick a branch' : 'Loading branches…'}
                    searchPlaceholder="Search branches…"
                    look="command"
                  />
                </div>
                <p className="mt-1.5 type-caption text-muted-soft">
                  {start === current
                    ? `The branch ${main} is on.`
                    : 'The new branch starts at its latest commit.'}
                </p>
              </div>
            </>
          ) : (
            <>
              <DialogField
                icon={<SearchIcon />}
                autoFocus
                aria-label="Search branches"
                value={query}
                placeholder="Search local and remote branches…"
                onChange={e => setQuery(e.target.value)}
              />
              <BranchList
                branches={matches}
                query={query}
                picked={picked}
                onPick={setPicked}
              />
              {choice?.kind === 'remote' && !choice.taken && (
                <p className="px-5 pb-3 type-caption text-muted-soft">
                  Creates a local {choice.name.replace(/^[^/]+\//, '')} that
                  tracks {choice.name}.
                </p>
              )}
            </>
          )}
          {error && (
            <Alert variant="destructive" className="mx-5 mb-3 w-auto">
              <CircleAlertIcon />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter
            keys={[
              ['↵', 'Create'],
              ['esc', 'Close'],
            ]}
          >
            <Button variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!valid || pending}>
              {pending && <SpinnerIcon size={13} />}
              Create worktree
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Local branches, then remote ones, newest first. Branches that can't get a worktree say why and can't be picked. */
function BranchList({
  branches,
  query,
  picked,
  onPick,
}: {
  branches: BranchChoice[] | null;
  query: string;
  picked: string | null;
  onPick: (name: string) => void;
}) {
  if (!branches) {
    return (
      <p className="flex h-56 items-start gap-1.5 px-5 py-3 type-small text-muted-ink">
        <SpinnerIcon size={12} />
        Loading branches
      </p>
    );
  }

  const local = branches.filter(b => b.kind === 'local');
  const remote = branches.filter(b => b.kind === 'remote');
  const heading = 'px-2 pt-2 pb-1 type-caption font-medium text-muted-soft';
  const row = (b: BranchChoice) => (
    <button
      key={`${b.kind}:${b.name}`}
      type="button"
      role="option"
      aria-selected={picked === b.name}
      disabled={!!b.taken}
      title={b.taken ? `${b.name}: ${b.taken}` : undefined}
      onClick={() => onPick(b.name)}
      className={cn(
        'flex h-7.5 w-full cursor-pointer items-center gap-2.5 rounded-(--radius-xs) px-2 text-left type-small text-body-strong hover:bg-surface-card hover:text-ink disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent [&_svg]:shrink-0 [&_svg]:text-muted-ink',
        picked === b.name && 'bg-surface-card text-ink',
      )}
    >
      {b.kind === 'local' ? (
        <GitBranchIcon size={14} />
      ) : (
        <CloudIcon size={14} />
      )}
      <span className="min-w-0 flex-1 truncate">{b.name}</span>
      <span className="shrink-0 type-caption text-muted-soft">
        {b.taken ?? (b.isDefault ? 'default' : relativeTime(b.committedAt))}
      </span>
      {picked === b.name && <CheckIcon size={14} className="text-primary!" />}
    </button>
  );

  return (
    <div
      role="listbox"
      aria-label="Branches"
      className="h-56 overflow-y-auto p-1 px-3"
    >
      {local.length > 0 && <p className={heading}>Local branches</p>}
      {local.map(row)}
      {remote.length > 0 && <p className={heading}>Remote branches</p>}
      {remote.map(row)}
      {branches.length === 0 && (
        <p className="px-2 py-3 type-small text-muted-soft">
          {query.trim()
            ? `No branches match “${query.trim()}”.`
            : 'No branches yet.'}
        </p>
      )}
    </div>
  );
}
