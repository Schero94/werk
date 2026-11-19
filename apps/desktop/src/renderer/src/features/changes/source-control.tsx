import type {Checkout, Place} from '@n8n-loop/protocol/host-api/inputs';
import type {
  BranchChoice,
  BranchLog,
  ChangeStage,
  LineCount,
  StagedChange,
  UnstagedChange,
} from '@n8n-loop/protocol/host-api/types';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloudDownloadIcon,
  FileIcon,
  LoaderIcon,
  MessageSquareIcon,
  MinusIcon,
  PlusIcon,
  RotateCwIcon,
  SearchIcon,
  SparklesIcon,
  Undo2Icon,
} from 'lucide-react';
import {type ReactNode, useEffect, useMemo, useState} from 'react';

import {isNullableString, useStoredState} from '@/app/use-stored-state';
import {Button} from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {VirtualRows} from '@/components/virtual-rows';
import {BranchPicker, SidebarAction} from '@/features/sidebar';
import {host, local as localHost} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {cn} from '@/lib/utils';

import {FilePath} from './diff-stat';
import type {FileChange} from './file-changes';
import {buildTree, treeOrder} from './file-tree';
import type {ReviewComment} from './review';
import {
  sourceControlAction,
  sourceControlMenuItems,
} from './source-control-action';
import {type FileStatus, type LoadedDiff, lineStats} from './use-file-diffs';
import type {GitActions} from './use-git-state';

/** Every file row is this tall, so the list can draw only the rows in view. */
const ROW_HEIGHT = 28;

const STATUS: Record<
  FileStatus,
  {letter: string; label: string; className: string}
> = {
  new: {letter: 'A', label: 'Added', className: 'text-success-ink'},
  modified: {letter: 'M', label: 'Modified', className: 'text-warning-ink'},
  deleted: {letter: 'D', label: 'Deleted', className: 'text-error-ink'},
};

/** The main button's dropdown entries, by what `sourceControlMenuItems` returns. */
const MENU_LABEL = {
  commit: 'Commit',
  'commit-push': 'Commit & push',
  push: 'Push',
  pull: 'Pull',
  fetch: 'Fetch',
} as const;

/** Copies the file's path as the host's filesystem sees it; falls back to the git-relative path when that's unknown. */
async function copyPath(path: string) {
  const found = await host.findFile(path).catch(() => null);
  await navigator.clipboard.writeText(
    found ? `${found.folder}/${found.relative}` : path,
  );
}

/** Copies the file's path relative to the repo, which is what every row already keys off. */
function copyRelativePath(path: string) {
  void navigator.clipboard.writeText(path);
}

/**
 * The right panel's Changes tab, as an editor's source control shows it: the thread's branch against the default one
 * (switchable in Local), what's staged in git's index with a box to commit it, the checkout's other uncommitted files
 * (the thread's first), which can be staged or discarded, and the branch's latest commits. The changes bar above the composer still commits
 * the thread's files on its own, through a scratch index.
 */
export function SourceControl({
  at,
  place,
  changes,
  diffs,
  statuses,
  comments,
  viewed,
  git,
  cloud,
  worktrees,
  hasPr,
  onOpenFile,
  onViewAll,
  onCreatePr,
}: {
  /** What git works on: the thread, or before a new thread starts, its checkout. */
  at: Checkout | null;
  /** The thread's project and worktree, so the remote can be fetched; the branch row shows no Fetch button without it. */
  place?: Place;
  changes: FileChange[];
  diffs: Map<string, LoadedDiff>;
  statuses: Map<string, FileStatus>;
  /** The review's comments and the files marked viewed, shown on each file's row. */
  comments: ReviewComment[];
  viewed: Set<string>;
  git: GitActions;
  /** A cloud thread's files can't be staged, committed or discarded yet. */
  cloud: boolean;
  /** The project's worktrees, so the branch picker can go to the one that holds a branch. */
  worktrees: {id: string; name: string}[];
  /** Whether the branch has a pull request open; null until the Checks tab has loaded that. */
  hasPr: boolean | null;
  /** A file was clicked: open that row's change, staged, unstaged or committed on the branch since `base`, in a tab. */
  onOpenFile: (path: string, stage: ChangeStage, base?: string) => void;
  onViewAll: () => void;
  /** The main button offered to create a PR: bring the Checks tab to the front. */
  onCreatePr: () => void;
}) {
  const [stagedOpen, setStagedOpen] = useState(true);
  const [changesOpen, setChangesOpen] = useState(true);
  const [message, setMessage] = useState('');
  const [branchOpen, setBranchOpen] = useState(true);
  const [commitsOpen, setCommitsOpen] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [writing, setWriting] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [base, setBase] = useStoredState<string | null>(
    `sourceControlBase:${place?.projectId ?? ''}`,
    null,
    isNullableString,
  );

  const log = useBranchLog(at, git, base, changes);
  const {staged, working} = useIndex(at, changes, git, cloud);
  const dirty = useLocalDirty(place, git);
  // Writing a message reads the thread's own changes.
  const threadId = typeof at === 'string' ? at : null;

  const writeMessage = async () => {
    if (!threadId) return;
    setWriting(true);
    setNote(null);

    try {
      setMessage(await host.suggestCommitMessage(threadId));
    } catch (err) {
      setNote(ipcErrorMessage(err));
    } finally {
      setWriting(false);
    }
  };

  const fetchRemote = async () => {
    if (!place) return;
    setFetching(true);

    try {
      const ok = await host.fetchBranches(place.projectId, place.placement);
      setNote(
        ok ? null : "Couldn't fetch: offline, or the remote wants a sign-in.",
      );

      if (ok) log?.reload();
    } finally {
      setFetching(false);
    }
  };

  const opens = useMemo(() => new Set(changes.map(c => c.path)), [changes]);
  // A file whose changes are all staged leaves Changes; a partly staged one stays in both. After the thread's own
  // files come the checkout's others, as an editor lists them.
  const unstaged = useMemo(() => {
    const whole = new Set(staged.filter(s => !s.partial).map(s => s.path));

    return [
      ...changes.filter(c => !whole.has(c.path)),
      ...working.filter(w => !opens.has(w.path)),
    ];
  }, [changes, staged, working, opens]);

  const query = filter.trim().toLowerCase();
  const shownStaged = useMemo(
    () =>
      query ? staged.filter(s => s.path.toLowerCase().includes(query)) : staged,
    [staged, query],
  );

  const shownUnstaged = useMemo(
    () =>
      query
        ? unstaged.filter(c => c.path.toLowerCase().includes(query))
        : unstaged,
    [unstaged, query],
  );

  const branchFiles = useMemo(() => {
    const all = log?.files ?? [];

    return query ? all.filter(f => f.path.toLowerCase().includes(query)) : all;
  }, [log?.files, query]);

  // The thread's files in the Changes page's order, so the list reads like the page.
  const files = useMemo(() => {
    const ours = shownUnstaged.filter(c => 'hunks' in c);

    return [
      ...treeOrder(buildTree(ours)),
      ...shownUnstaged.filter(c => !('hunks' in c)),
    ];
  }, [shownUnstaged]);

  // A row opens its part of the change as git has it; the Changes page shows the thread's whole edit instead.
  const open = (path: string) => onOpenFile(path, 'unstaged');

  const notesByPath = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of comments) counts.set(c.path, (counts.get(c.path) ?? 0) + 1);

    return counts;
  }, [comments]);

  const canDiscard = !cloud && git.busy === null;
  const canCommit =
    !cloud && git.busy === null && staged.length > 0 && !!message.trim();

  const commit = async () => {
    if (await git.commitStaged(message)) setMessage('');
  };

  const hasUpstream = !!log && log.upstream !== null;
  const mainAction = log
    ? sourceControlAction({
        hasUnstaged: unstaged.length > 0,
        hasStaged: staged.length > 0,
        canCommit,
        hasUpstream,
        ahead: log.upstream?.ahead ?? 0,
        behind: log.upstream?.behind ?? 0,
        isDefaultBranch: !!log.branch && log.branch === log.defaultBranch,
        hasPr,
      })
    : null;

  const menuItems = mainAction
    ? sourceControlMenuItems({
        hasStaged: staged.length > 0,
        canCommit,
        hasUpstream,
        main: mainAction.kind,
      })
    : [];

  const runMainAction = async () => {
    switch (mainAction?.kind) {
      case 'stage-all':
        return void git.stage(unstaged.map(c => c.path));
      case 'commit':
        return commit();
      case 'publish':
      case 'push':
        return git.push();
      case 'pull':
        return git.pull();
      case 'sync':
        // A failed pull keeps its error; pushing anyway would only replace it with git's rejection.
        return git.pull().then(ok => (ok ? git.push() : undefined));
      case 'create-pr':
        return onCreatePr();
      default:
        return undefined;
    }
  };

  const runMenuItem = async (
    item: 'commit' | 'commit-push' | 'push' | 'pull' | 'fetch',
  ) => {
    switch (item) {
      case 'commit':
        return commit();

      case 'commit-push':
        if (await git.commitStaged(message)) {
          setMessage('');

          return git.push();
        }

        return undefined;
      case 'push':
        return git.push();
      case 'pull':
        return git.pull();
      case 'fetch':
        return fetchRemote();
    }
  };

  const local = place && !cloud ? place : null;
  const pl = place?.placement ?? 'local';

  const goTo = (name: string) => {
    const w = worktrees.find(x => x.name === name);
    if (place && w) void host.newThread(place.projectId, w.id);
  };

  const switchBranch = async (branch: string, create?: boolean) => {
    if (!local) return;

    try {
      const result = await host.checkoutLocal(
        local.projectId,
        branch,
        pl,
        undefined,
        create,
      );

      setNote(result.warnings.join(' ') || null);
    } catch (err) {
      setNote(ipcErrorMessage(err));
    }

    await git.refresh();
  };

  /** Hands a git job to the agent, in a new thread in Local. */
  const askAgent = async (text: string) => {
    if (!local) return;
    await host.newThread(local.projectId, undefined, pl);
    await host.sendMessage({text, attachments: []});
  };

  const discard = async (paths: string[]) => {
    const what =
      paths.length === 1
        ? paths[0]?.split(/[\\/]/).at(-1)
        : `all ${paths.length} files`;

    if (!confirm(`Discard the changes in ${what}? This can't be undone.`))
      return;
    // The Changes list holds what isn't staged, so what's staged stays.
    const skipped = await git.discard(paths, 'unstaged');
    setNote(
      skipped?.length
        ? `${skipped.length === 1 ? 'One file was' : `${skipped.length} files were`} left as they are: other threads changed them too, or they're outside git.`
        : null,
    );
  };

  /** A changed file's row: one of the thread's, with its line counts, or another in the checkout, with its git status. */
  const renderRow = (change: FileChange | UnstagedChange) => {
    const {path} = change;
    const ours = 'hunks' in change;
    const status = ours ? statuses.get(path) : change.status;
    const diff = diffs.get(path);
    const stats = ours ? lineStats(change, diff) : change.lines;
    // A binary file has no lines to count, like the checkout's other binary rows.
    const binary = diff && !('error' in diff) && diff.binary;
    const notes = notesByPath.get(path) ?? 0;
    const seen = viewed.has(path);

    return (
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <div className="group/file flex h-full items-center gap-1.5 rounded-(--radius-sm) pr-2 pl-2 transition-colors duration-(--duration-fast) hover:bg-surface-card" />
          }
        >
          <button
            type="button"
            onClick={() => open(path)}
            className={cn(
              'flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left',
              seen ? 'text-muted-ink' : 'text-body-strong',
            )}
          >
            <FileIcon
              size={14}
              strokeWidth={1.5}
              className="shrink-0 text-muted-soft"
            />
            <FilePath path={path} />
            {seen && (
              <CheckIcon
                size={13}
                aria-label="Viewed"
                className="shrink-0 text-success-ink"
              />
            )}
          </button>
          {notes > 0 && (
            <span
              title={`${notes} review comment${notes === 1 ? '' : 's'}`}
              className="inline-flex shrink-0 items-center gap-0.5 text-[12px] text-muted-ink"
            >
              <MessageSquareIcon size={12} />
              {notes}
            </span>
          )}
          {!cloud && (
            <SidebarAction
              aria-label={`Stage ${path}`}
              title="Stage"
              disabled={git.busy !== null}
              onClick={() => void git.stage([path])}
              className="opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100"
            >
              <PlusIcon size={13} />
            </SidebarAction>
          )}
          {!cloud && (
            <SidebarAction
              aria-label={`Discard changes in ${path}`}
              title="Discard changes"
              disabled={!canDiscard}
              onClick={() => void discard([path])}
              className="opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100"
            >
              <Undo2Icon size={13} />
            </SidebarAction>
          )}
          {stats && !binary && <LineStat {...stats} />}
          {status && (
            <span
              title={STATUS[status].label}
              className={cn(
                'w-3 shrink-0 text-center font-mono text-[12px] font-semibold',
                STATUS[status].className,
              )}
            >
              {STATUS[status].letter}
            </span>
          )}
        </ContextMenuTrigger>
        <ContextMenuContent>
          <FileRowMenu
            path={path}
            staged={false}
            cloud={cloud}
            busy={git.busy !== null}
            canDiscard={canDiscard}
            onOpen={() => open(path)}
            onStage={() => void git.stage([path])}
            onDiscard={() => void discard([path])}
          />
        </ContextMenuContent>
      </ContextMenu>
    );
  };

  const renderStaged = ({path, status, partial, lines}: StagedChange) => (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div className="group/file flex h-full items-center gap-1.5 rounded-(--radius-sm) pr-2 pl-2 transition-colors duration-(--duration-fast) hover:bg-surface-card" />
        }
      >
        <button
          type="button"
          onClick={() => onOpenFile(path, 'staged')}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left text-body-strong"
        >
          <FileIcon
            size={14}
            strokeWidth={1.5}
            className="shrink-0 text-muted-soft"
          />
          <FilePath path={path} />
          {partial && (
            <span
              title="It has changes that aren't staged too"
              className="shrink-0 type-caption text-muted-ink"
            >
              partly
            </span>
          )}
        </button>
        <SidebarAction
          aria-label={`Unstage ${path}`}
          title="Unstage"
          disabled={git.busy !== null}
          onClick={() => void git.unstage([path])}
          className="opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100"
        >
          <MinusIcon size={13} />
        </SidebarAction>
        {lines && <LineStat {...lines} />}
        <span
          title={STATUS[status].label}
          className={cn(
            'w-3 shrink-0 text-center font-mono text-[12px] font-semibold',
            STATUS[status].className,
          )}
        >
          {STATUS[status].letter}
        </span>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <FileRowMenu
          path={path}
          staged
          cloud={cloud}
          busy={git.busy !== null}
          canDiscard={false}
          onOpen={() => onOpenFile(path, 'staged')}
          onStage={() => void git.unstage([path])}
        />
      </ContextMenuContent>
    </ContextMenu>
  );

  const renderBranchFile = ({path, status, lines}: BranchLog['files'][0]) => (
    <button
      type="button"
      onClick={() => onOpenFile(path, 'branch', log?.base ?? undefined)}
      className="flex h-full w-full cursor-pointer items-center gap-1.5 rounded-(--radius-sm) pr-2 pl-2 text-left text-body-strong transition-colors duration-(--duration-fast) hover:bg-surface-card"
    >
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <FileIcon
          size={14}
          strokeWidth={1.5}
          className="shrink-0 text-muted-soft"
        />
        <FilePath path={path} />
      </span>
      {lines && <LineStat {...lines} />}
      <span
        title={STATUS[status].label}
        className={cn(
          'w-3 shrink-0 text-center font-mono text-[12px] font-semibold',
          STATUS[status].className,
        )}
      >
        {STATUS[status].letter}
      </span>
    </button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {log && (
        <div className="shrink-0 px-4 pb-2 text-[11px] text-muted-ink">
          <div className="flex items-center justify-end gap-1">
            {place && (
              <SidebarAction
                aria-label="Fetch from remote"
                title="Fetch from remote"
                disabled={fetching}
                onClick={() => void fetchRemote()}
              >
                <CloudDownloadIcon
                  size={13}
                  className={cn(fetching && 'animate-pulse')}
                />
              </SidebarAction>
            )}
            <SidebarAction
              aria-label="Filter files"
              title="Filter files"
              onClick={() => {
                setFilterOpen(o => !o);
                setFilter('');
              }}
            >
              <SearchIcon size={13} />
            </SidebarAction>
          </div>
          <div className="mt-1 flex min-w-0 items-center gap-2 font-mono">
            <span className="flex min-w-0 flex-1 items-center">
              {local && local.worktreeId === null ? (
                <BranchPicker
                  asTitle
                  projectId={local.projectId}
                  placement={pl}
                  current={log.branch}
                  dirty={dirty}
                  disabled={git.busy !== null}
                  onSwitch={(branch, create) =>
                    void switchBranch(branch, create)
                  }
                  onAgent={text => void askAgent(text)}
                  onWorktree={branch =>
                    void host.createWorktree(local.projectId, {
                      existing: branch,
                      placement: pl,
                    })
                  }
                  onGoTo={goTo}
                  onNewWorktree={() =>
                    void host.createWorktree(local.projectId, {placement: pl})
                  }
                />
              ) : (
                <span
                  className="truncate font-medium text-body-strong"
                  title={log.branch ?? 'Detached HEAD'}
                >
                  {log.branch ?? 'Detached HEAD'}
                </span>
              )}
            </span>
            {log.lines &&
              (log.lines.additions > 0 || log.lines.deletions > 0) && (
                <span
                  className="flex shrink-0 gap-1 tabular-nums"
                  title={`Lines changed since the branch left ${log.base}, uncommitted ones included`}
                >
                  {log.lines.additions > 0 && (
                    <span className="text-diff-insert-ink">
                      +{log.lines.additions.toLocaleString()}
                    </span>
                  )}
                  {log.lines.deletions > 0 && (
                    <span className="text-diff-delete-ink">
                      −{log.lines.deletions.toLocaleString()}
                    </span>
                  )}
                </span>
              )}
          </div>
          {log.base && log.base !== log.branch && (
            <div className="flex min-w-0 items-center gap-1.5 font-mono">
              <span aria-hidden className="shrink-0 text-muted-soft">
                →
              </span>
              <span className="flex min-w-0 flex-1">
                {place ? (
                  <CompareBase
                    projectId={place.projectId}
                    placement={pl}
                    log={log}
                    value={base}
                    onChange={setBase}
                  />
                ) : (
                  <span className="truncate text-body-strong">{log.base}</span>
                )}
              </span>
              {log.ahead > 0 && (
                <span
                  className="shrink-0 tabular-nums text-muted-soft"
                  title={`${log.ahead} ${log.ahead === 1 ? 'commit' : 'commits'} ahead of ${log.base}`}
                >
                  ↑{log.ahead}
                </span>
              )}
              {log.behind > 0 && (
                <span
                  className="shrink-0 tabular-nums text-muted-soft"
                  title={`${log.behind} ${log.behind === 1 ? 'commit' : 'commits'} behind ${log.base}`}
                >
                  ↓{log.behind}
                </span>
              )}
            </div>
          )}
        </div>
      )}
      {filterOpen && (
        <div className="shrink-0 px-4 pb-2">
          <Input
            aria-label="Filter files by name"
            autoFocus
            value={filter}
            onChange={e => setFilter(e.target.value)}
            placeholder="Filter files"
            className="h-7 type-small"
          />
        </div>
      )}
      {(git.error ?? note) && (
        <p
          aria-live="polite"
          className="shrink-0 px-4 pb-2 type-caption text-muted-ink"
        >
          {git.error ?? note}
        </p>
      )}
      {!cloud && (
        <div className="shrink-0 px-4 pb-2">
          <div className="relative">
            <Textarea
              aria-label="Commit message"
              placeholder="Message"
              rows={2}
              value={message}
              onChange={e => setMessage(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  if (canCommit) void commit();
                }
              }}
              className="min-h-0 resize-none py-1.5 pr-7 pl-2 type-small"
            />
            <SidebarAction
              aria-label="Write commit message"
              title="Write a message for the staged changes"
              disabled={!threadId || staged.length === 0 || writing}
              onClick={() => void writeMessage()}
              className="absolute top-1 right-1"
            >
              {writing ? (
                <LoaderIcon size={13} className="animate-spin" />
              ) : (
                <SparklesIcon size={13} />
              )}
            </SidebarAction>
          </div>
          {mainAction && (
            <div className="mt-1.5 flex">
              <Button
                size="sm"
                className={cn(
                  'flex-1',
                  menuItems.length > 0 && 'rounded-r-none',
                )}
                disabled={mainAction.disabled || git.busy !== null}
                title={
                  mainAction.kind === 'commit' && staged.length === 0
                    ? 'Stage files to commit them'
                    : mainAction.label
                }
                onClick={() => void runMainAction()}
              >
                {mainAction.label}
              </Button>
              {menuItems.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        size="sm"
                        aria-label="More git actions"
                        disabled={git.busy !== null}
                        className="w-6 rounded-l-none border-l border-canvas/20 px-0"
                      />
                    }
                  >
                    <ChevronDownIcon size={13} />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {menuItems.map(item => (
                      <DropdownMenuItem
                        key={item}
                        onClick={() => void runMenuItem(item)}
                      >
                        {MENU_LABEL[item]}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          )}
        </div>
      )}
      {staged.length > 0 && (
        <>
          <Section
            title="Staged Changes"
            count={shownStaged.length}
            open={stagedOpen}
            onToggle={() => setStagedOpen(o => !o)}
          >
            <SidebarAction
              aria-label="Unstage all"
              title="Unstage all"
              disabled={git.busy !== null}
              onClick={() => void git.unstage(staged.map(s => s.path))}
            >
              <MinusIcon size={13} />
            </SidebarAction>
          </Section>
          {stagedOpen && (
            <div className="max-h-[30%] min-h-0 shrink-0 overflow-y-auto px-2">
              <VirtualRows
                rows={shownStaged}
                rowHeight={ROW_HEIGHT}
                rowKey={s => s.path}
                renderRow={renderStaged}
              />
            </div>
          )}
        </>
      )}
      <Section
        title="Changes"
        count={shownUnstaged.length}
        open={changesOpen}
        onToggle={() => setChangesOpen(o => !o)}
      >
        {!cloud && unstaged.length > 0 && (
          <SidebarAction
            aria-label="Stage all changes"
            title="Stage all changes"
            disabled={git.busy !== null}
            onClick={() => void git.stage(unstaged.map(c => c.path))}
          >
            <PlusIcon size={13} />
          </SidebarAction>
        )}
        {canDiscard && unstaged.length > 0 && (
          <SidebarAction
            aria-label="Discard all changes"
            title="Discard all changes"
            onClick={() => void discard(unstaged.map(c => c.path))}
          >
            <Undo2Icon size={13} />
          </SidebarAction>
        )}
        {/* The page loads its diffs through the thread, so a checkout with no thread yet has none. */}
        {threadId && (unstaged.length > 0 || staged.length > 0) && (
          <button
            type="button"
            onClick={onViewAll}
            className="cursor-pointer rounded-(--radius-xs) px-1.5 py-0.5 type-caption text-muted-ink hover:bg-hairline-soft hover:text-ink"
          >
            View all
          </button>
        )}
      </Section>
      {changesOpen && (
        <div className="min-h-[20%] flex-1 overflow-y-auto px-2">
          {unstaged.length > 0 ? (
            <VirtualRows
              rows={files}
              rowHeight={ROW_HEIGHT}
              rowKey={c => c.path}
              renderRow={renderRow}
            />
          ) : (
            <p className="px-2 py-1 type-small text-muted-ink">
              {staged.length > 0 ? 'Everything is staged.' : 'No changes yet.'}
            </p>
          )}
        </div>
      )}
      {branchFiles.length > 0 && (
        <>
          <Section
            title="Committed on Branch"
            count={branchFiles.length}
            countTitle={
              query
                ? undefined
                : `${branchFiles.length} ${branchFiles.length === 1 ? 'file' : 'files'} changed vs ${log?.base}`
            }
            open={branchOpen}
            onToggle={() => setBranchOpen(o => !o)}
          />
          {branchOpen && (
            <div className="max-h-[30%] min-h-0 shrink overflow-y-auto px-2">
              <VirtualRows
                rows={branchFiles}
                rowHeight={ROW_HEIGHT}
                rowKey={f => f.path}
                renderRow={renderBranchFile}
              />
            </div>
          )}
        </>
      )}
      {log && (
        <>
          <Section
            title="Commits"
            count={log.commits.length}
            open={commitsOpen}
            onToggle={() => setCommitsOpen(o => !o)}
          >
            <SidebarAction
              aria-label="Refresh commits"
              title="Refresh"
              onClick={log.reload}
            >
              <RotateCwIcon size={13} />
            </SidebarAction>
          </Section>
          {commitsOpen && <Commits log={log} />}
        </>
      )}
    </div>
  );
}

/** A file row's right-click menu: open and copy its path, reveal it, and the same stage/unstage and discard the row offers. */
function FileRowMenu({
  path,
  staged,
  cloud,
  busy,
  canDiscard,
  onOpen,
  onStage,
  onDiscard,
}: {
  path: string;
  staged: boolean;
  cloud: boolean;
  busy: boolean;
  canDiscard: boolean;
  onOpen: () => void;
  onStage: () => void;
  onDiscard?: () => void;
}) {
  return (
    <>
      <DropdownMenuItem onClick={onOpen}>Open</DropdownMenuItem>
      <DropdownMenuItem onClick={() => void copyPath(path)}>
        Copy path
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => copyRelativePath(path)}>
        Copy relative path
      </DropdownMenuItem>
      {!!localHost() && (
        <DropdownMenuItem
          onClick={() =>
            void localHost()
              ?.openFile(path, 'reveal')
              .catch(() => undefined)
          }
        >
          Reveal in Finder
        </DropdownMenuItem>
      )}
      {!cloud && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={busy} onClick={onStage}>
            {staged ? 'Unstage' : 'Stage'}
          </DropdownMenuItem>
          {onDiscard && (
            <DropdownMenuItem disabled={!canDiscard} onClick={onDiscard}>
              Discard changes
            </DropdownMenuItem>
          )}
        </>
      )}
    </>
  );
}

/** A collapsible heading with a count, and its actions on the right. */
export function Section({
  title,
  count,
  countTitle,
  open,
  onToggle,
  children,
}: {
  title: string;
  count: number;
  /** Says what the count counts, on hover. */
  countTitle?: string;
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-0.5 px-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 px-2 text-left type-caption font-medium tracking-wide text-muted-soft uppercase hover:text-ink"
      >
        <ChevronRightIcon
          size={12}
          className={cn('shrink-0 transition-transform', open && 'rotate-90')}
        />
        {title}
        <span title={countTitle} className="tabular-nums">
          {count}
        </span>
      </button>
      {children}
    </div>
  );
}

/** The branch's latest commits on a line, newest first, with the branch and the base marked where they point. */
function Commits({log}: {log: BranchLog}) {
  if (log.commits.length === 0)
    return (
      <p className="shrink-0 px-4 py-1 type-small text-muted-ink">
        No commits yet.
      </p>
    );

  return (
    <ol className="max-h-[45%] min-h-0 shrink overflow-y-auto px-2 pb-3">
      {log.commits.map((c, i) => (
        <li
          key={c.hash}
          title={`${c.subject}\n${c.author}, ${new Date(c.time * 1000).toLocaleString()}\n${c.hash.slice(0, 7)}`}
          className="relative flex h-7 items-center gap-2 pr-2 pl-6 text-[13px]"
        >
          <span
            aria-hidden
            className={cn(
              'absolute left-[11.5px] w-px bg-muted-soft',
              i === 0 ? 'top-1/2' : 'top-0',
              i === log.commits.length - 1 ? 'bottom-1/2' : 'bottom-0',
            )}
          />
          <span
            aria-hidden
            className="absolute top-1/2 left-2 size-2 -translate-y-1/2 rounded-full border-[1.5px] border-muted-ink [background:var(--color-canvas)]"
          />
          <span className="min-w-0 flex-1 truncate text-body-strong">
            {c.subject}
          </span>
          {c.refs.map(r => (
            <span
              key={r}
              className="max-w-28 shrink-0 truncate rounded-(--radius-xs) bg-surface-card px-1.5 text-[11px] leading-[18px] text-muted-ink"
            >
              {r}
            </span>
          ))}
        </li>
      ))}
    </ol>
  );
}

/** A file's lines added and removed, at the end of its row or a diff tab's title; a side with none is left out. */
export function LineStat({
  additions,
  deletions,
  className = 'text-[12px]',
}: LineCount & {className?: string}) {
  return (
    <span className={cn('shrink-0 font-mono tabular-nums', className)}>
      {additions > 0 && (
        <span className="text-diff-insert-ink">+{additions}</span>
      )}
      {additions > 0 && deletions > 0 && ' '}
      {deletions > 0 && (
        <span className="text-diff-delete-ink">−{deletions}</span>
      )}
    </span>
  );
}

/** The base the branch is compared against: a picker over the project's remote branches, remembered per project. */
function CompareBase({
  projectId,
  placement,
  log,
  value,
  onChange,
}: {
  projectId: string;
  placement: 'local' | 'cloud';
  log: BranchLog;
  value: string | null;
  onChange: (base: string | null) => void;
}) {
  const [branches, setBranches] = useState<BranchChoice[] | null>(null);

  const load = () => {
    host
      .listBranches(projectId, '', placement)
      .then(list => setBranches(list.filter(b => b.kind === 'remote')))
      .catch(() => setBranches([]));
  };

  return (
    <DropdownMenu onOpenChange={open => open && load()}>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            title={`Change the branch to compare with (${log.base})`}
            className="min-w-0 cursor-pointer truncate font-medium text-body-strong underline decoration-hairline underline-offset-2 hover:text-ink hover:decoration-ink"
          />
        }
      >
        {log.base}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem
          className={cn(value === null && 'font-semibold')}
          onClick={() => onChange(null)}
        >
          {log.defaultBranch ?? 'Default branch'} (default)
        </DropdownMenuItem>
        {branches === null ? (
          <DropdownMenuItem disabled>Loading…</DropdownMenuItem>
        ) : (
          branches.map(b => (
            <DropdownMenuItem
              key={b.name}
              className={cn(b.name === value && 'font-semibold')}
              onClick={() => onChange(b.name)}
            >
              {b.name}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The thread's branch and latest commits, loaded again after a commit, a push or a discard, when asked, and, for its
 * line count, when the thread's files change or the window regains focus.
 */
function useBranchLog(
  at: Checkout | null,
  git: GitActions,
  base: string | null,
  changes: FileChange[],
) {
  const [log, setLog] = useState<BranchLog | null>(null);
  const [reloads, setReloads] = useState(0);
  // Commits made outside the panel, by the agent or in a terminal, change the unpushed count.
  const unpushed = git.state?.unpushed;
  const edits = changes.reduce((n, c) => n + c.hunks.length, 0);

  useEffect(() => {
    if (!at) return;
    let live = true;

    const load = () =>
      host.getBranchLog(at, base ?? undefined).then(
        l => live && setLog(l),
        () => live && setLog(null),
      );

    // Edits during a turn wait for a pause, as the git state does.
    const timer = setTimeout(load, 200);
    window.addEventListener('focus', load);

    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener('focus', load);
    };
    // `edits` only triggers a refresh.
  }, [at, git.version, unpushed, reloads, base, edits]);

  return at && log ? {...log, reload: () => setReloads(n => n + 1)} : null;
}

/**
 * What's staged in git's index and what isn't yet, across the checkout, loaded again when the thread's files change,
 * after any stage, unstage, commit or discard, and when the window regains focus.
 */
export function useIndex(
  at: Checkout | null,
  changes: FileChange[],
  git: GitActions,
  cloud: boolean,
): {staged: StagedChange[]; working: UnstagedChange[]} {
  const [entry, setEntry] = useState<{
    at: Checkout | null;
    staged: StagedChange[];
    working: UnstagedChange[];
  }>({at, staged: [], working: []});

  const paths = changes.map(c => c.path).join('\n');
  const edits = changes.reduce((n, c) => n + c.hunks.length, 0);

  useEffect(() => {
    if (!at || cloud) return;
    let live = true;

    const load = () => {
      const named = paths ? paths.split('\n') : [];

      Promise.all([
        host.getStagedChanges(at, named),
        host.getUnstagedChanges(at, named),
      ]).then(
        ([staged, working]) => live && setEntry({at, staged, working}),
        () => live && setEntry({at, staged: [], working: []}),
      );
    };

    // Edits during a turn wait for a pause, as the git state does.
    const timer = setTimeout(load, 200);
    // The user may stage in a terminal; pick that up when they come back.
    window.addEventListener('focus', load);

    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener('focus', load);
    };
    // `edits` only triggers a refresh.
  }, [at, cloud, paths, edits, git.version, git.indexVersion]);

  return entry.at === at && !cloud ? entry : NONE;
}

const NONE = {staged: [], working: []};

/** How many uncommitted files Local has, which the branch picker says come along when it switches. */
function useLocalDirty(place: Place | undefined, git: GitActions) {
  const [dirty, setDirty] = useState(0);
  const projectId = place?.projectId;
  const pl = place?.placement;

  useEffect(() => {
    if (!projectId) return;
    let live = true;
    host.getWorktreeStatus(projectId, pl).then(
      s => live && setDirty(s.current.dirty),
      () => undefined,
    );

    return () => {
      live = false;
    };
  }, [projectId, pl, git.version, git.indexVersion]);

  return dirty;
}
