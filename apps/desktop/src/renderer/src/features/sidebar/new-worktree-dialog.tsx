import type {CreateWorktreeInput} from '@rokura/protocol/host-api/inputs';
import type {BranchChoice, Placement} from '@rokura/protocol/host-api/types';
import {
  CircleAlertIcon,
  CloudIcon,
  GitBranchIcon,
  SearchIcon,
} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';

import {Field, FieldDescription, FieldLabel} from '@/components/field';
import {CheckIcon, SpinnerIcon} from '@/components/icons';
import {SearchSelect, type SearchSelectGroup} from '@/components/search-select';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Button} from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {Input} from '@/components/ui/input';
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
    const option = (b: BranchChoice) => ({value: b.name, label: b.name});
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

  const segment = (id: Mode, label: string) => (
    <button
      type="button"
      aria-pressed={mode === id}
      onClick={() => {
        setMode(id);
        setError(null);
      }}
      className={cn(
        'flex-1 cursor-pointer rounded-(--radius-xs) px-3 py-1 type-small transition-colors',
        mode === id
          ? 'bg-surface text-ink shadow-sm'
          : 'text-muted-ink hover:text-ink',
      )}
    >
      {label}
    </button>
  );

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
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
                ? "A separate folder on the project's cloud machine. Cloud stays on its branch."
                : 'A separate folder for threads to work in. Your terminal and editor stay on Local.'}
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-1 rounded-(--radius-sm) bg-surface-card p-1">
            {segment('new', 'New branch')}
            {segment('existing', 'Existing branch')}
          </div>
          {mode === 'new' ? (
            <>
              <Field>
                <FieldLabel htmlFor="worktree-branch">Branch name</FieldLabel>
                <Input
                  id="worktree-branch"
                  autoFocus
                  value={name}
                  placeholder="feat/my-change"
                  spellCheck={false}
                  autoComplete="off"
                  onChange={e => setName(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="worktree-from">Start from</FieldLabel>
                <SearchSelect
                  id="worktree-from"
                  className="w-full"
                  value={start}
                  onValueChange={setFrom}
                  groups={startGroups}
                  placeholder={starts ? 'Pick a branch' : 'Loading branches…'}
                  searchPlaceholder="Search branches"
                />
                <FieldDescription>
                  {start === current
                    ? `The branch ${main} is on.`
                    : 'The new branch starts at its latest commit.'}
                </FieldDescription>
              </Field>
            </>
          ) : (
            <Field>
              <div className="relative">
                <SearchIcon
                  size={14}
                  className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-ink"
                />
                <Input
                  autoFocus
                  aria-label="Search branches"
                  value={query}
                  placeholder="Search local and remote branches"
                  spellCheck={false}
                  autoComplete="off"
                  onChange={e => setQuery(e.target.value)}
                  className="pl-8"
                />
              </div>
              <BranchList
                branches={matches}
                query={query}
                picked={picked}
                onPick={setPicked}
              />
              {choice?.kind === 'remote' && !choice.taken && (
                <FieldDescription>
                  Creates a local {choice.name.replace(/^[^/]+\//, '')} that
                  tracks {choice.name}.
                </FieldDescription>
              )}
            </Field>
          )}
          {error && (
            <Alert variant="destructive">
              <CircleAlertIcon />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || pending}>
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
      <p className="flex items-center gap-1.5 px-2 py-3 type-small text-muted-ink">
        <SpinnerIcon size={12} />
        Loading branches
      </p>
    );
  }

  const local = branches.filter(b => b.kind === 'local');
  const remote = branches.filter(b => b.kind === 'remote');
  const heading = 'px-2 pt-2 pb-1 type-caption font-medium text-muted-ink';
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
        'flex w-full cursor-pointer items-center gap-2 rounded-(--radius-xs) px-2 py-1.5 text-left type-small text-ink hover:bg-surface-card disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent [&_svg]:shrink-0 [&_svg]:text-muted-ink',
        picked === b.name && 'bg-surface-card',
      )}
    >
      {b.kind === 'local' ? (
        <GitBranchIcon size={13} />
      ) : (
        <CloudIcon size={13} />
      )}
      <span className="min-w-0 flex-1 truncate">{b.name}</span>
      <span className="shrink-0 type-caption text-muted-soft">
        {b.taken ?? (b.isDefault ? 'default' : relativeTime(b.committedAt))}
      </span>
      {picked === b.name && <CheckIcon size={12} />}
    </button>
  );

  return (
    <div
      role="listbox"
      aria-label="Branches"
      className="max-h-[260px] overflow-y-auto"
    >
      {local.length > 0 && <p className={heading}>Local branches</p>}
      {local.map(row)}
      {remote.length > 0 && <p className={heading}>Remote branches</p>}
      {remote.map(row)}
      {branches.length === 0 && (
        <p className="px-2 py-3 type-small text-muted-ink">
          {query.trim()
            ? `No branches match “${query.trim()}”.`
            : 'No branches yet.'}
        </p>
      )}
    </div>
  );
}
