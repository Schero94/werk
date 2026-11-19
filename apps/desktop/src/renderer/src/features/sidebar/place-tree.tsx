import type {
  GitJob,
  Placement,
  Project,
  RepoBranchStatus,
  ThreadSummary,
  Workspace,
  Worktree,
  WorktreeStatus,
} from '@n8n-loop/protocol/host-api/types';
import {CloudIcon, GitBranchIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {ChevronRightIcon, SpinnerIcon} from '@/components/icons';
import {DropdownMenuItem} from '@/components/ui/dropdown-menu';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {relativeTime} from '@/lib/relative-time';
import {cn} from '@/lib/utils';

import {BranchPicker} from './branch-picker';
import {
  BRANCH_LINE,
  THREAD_LIMIT,
  branchesOf,
  displayPath,
  hasConflicts,
  repoLine,
  repoName,
} from './place-format';
import {PlaceHeader} from './place-header';
import {ThreadRow} from './thread-row';
import type {GitActions} from './use-git-actions';
import {mainMenu, worktreeMenu} from './worktree-menu';

/** A place's fold, for its header, and the git changes waiting there. */
export interface FoldProps {
  folded: boolean;
  onToggleFold: () => void;
  threads: ThreadSummary[];
  jobs: GitJob[];
}

/** What a project's places share, whichever machine they're on. */
export interface PlaceShared {
  project: Project;
  /** The project's threads, as the sidebar lists them. */
  threads: ThreadSummary[];
  git: GitActions;
  folds: ReadonlySet<string>;
  foldOf: (key: string, own: ThreadSummary[]) => FoldProps;
  /** A place's threads as listed: a folded place still lists the open thread. */
  shown: (key: string, own: ThreadSummary[]) => ThreadSummary[];
  /** The new thread view is open in this project. */
  drafting: boolean;
  draftWorktree: Workspace['activeWorktreeId'];
  draftingCloud: boolean;
  activeThreadId: string | null;
  onOpenThread?: () => void;
  /** Opens the project's settings at its threads. */
  onMore: () => void;
  /** Opens the conflicts page for a main checkout (null) or a worktree, when the app offers one. */
  openConflicts?: (worktreeId: string | null, placement?: Placement) => void;
  onNewWorktree: (placement: Placement) => void;
}

/**
 * A main checkout and its worktrees: Local's on this computer, or Cloud's on the project's machine. Cloud mirrors
 * Local, so both are drawn by the same code; only the machine (and what only a folder here can do) differs.
 */
export function PlaceTree({
  shared,
  placement: pl,
  status,
  folder,
  openTerminal,
  cloudItems,
  renaming,
  onRenaming,
  removing,
  onRemoving,
}: {
  shared: PlaceShared;
  placement: Placement;
  status: WorktreeStatus | null;
  /** The project's first folder: Local's path, where its terminal opens. */
  folder: string | null;
  /** Opens a terminal tab in Local (null) or a worktree, when the app offers them. */
  openTerminal?: (worktreeId: string | null) => () => void;
  /** Cloud's own menu items. */
  cloudItems: ReactNode;
  /** The worktree whose name is being edited in place. */
  renaming: string | null;
  onRenaming: (worktreeId: string | null) => void;
  /** The worktree being removed: its row says so until it's gone (or the removal failed). */
  removing: string | null;
  onRemoving: (worktreeId: string | null) => void;
}): ReactNode {
  const {project, threads, git, folds, foldOf, shown, openConflicts} = shared;
  const {busy, run} = git;
  const main = pl === 'cloud' ? 'Cloud' : 'Local';
  const defaultBranch = status?.defaultBranch ?? null;
  const localBranch = status?.branch ?? null;
  /** What Local updates from and merges into: the default branch, unless Local is on it. */
  const localBase =
    localBranch && defaultBranch && localBranch !== defaultBranch
      ? defaultBranch
      : null;

  /**
   * A worktree holding the default branch while Local is on another one. Older versions of the app left projects like
   * this; git won't check a branch out twice, so Local can't switch to the default branch or merge into it until the
   * two trade branches.
   */
  const worktrees = project.worktrees.filter(
    w => (w.placement ?? 'local') === pl,
  );

  const stuck = (w: Worktree) =>
    !!defaultBranch &&
    localBranch !== defaultBranch &&
    !w.problem &&
    w.repos.some(r => r.branch === defaultBranch);

  const localNewThread = () => void host.newThread(project.id, undefined, pl);
  const mainThreads = threads.filter(
    t => t.worktreeId === null && t.placement === pl,
  );

  const listProps = {
    project,
    activeThreadId: shared.activeThreadId,
    onOpenThread: shared.onOpenThread,
    onMore: shared.onMore,
  };

  const repos = status?.current.repos ?? [];
  const split = new Set(repos.map(r => r.branch)).size > 1;
  /** Local's branch picker: for one repository when they're on different branches, else for all of them. */
  const picker = (repo?: RepoBranchStatus, asTitle = false) => (
    <BranchPicker
      key={repo?.name ?? ''}
      asTitle={asTitle}
      projectId={project.id}
      placement={pl}
      repo={repo?.name}
      current={repo ? repo.branch : localBranch}
      repoCount={repo ? 1 : Math.max(repos.length, 1)}
      dirty={repo ? repo.dirty : (status?.current.dirty ?? 0)}
      disabled={busy}
      onSwitch={(branch, create) =>
        void git.switchLocal(pl, branch, repo?.name, create)
      }
      onAgent={text => void git.askAgentHere(pl, text)}
      onWorktree={branch =>
        void run(
          () =>
            host.createWorktree(project.id, {
              existing: branch,
              placement: pl,
            }),
          null,
          false,
          undefined,
          pl,
        )
      }
      onGoTo={name => {
        const w = worktrees.find(x => x.name === name);
        if (w) void git.goTo(w.id);
      }}
      onNewWorktree={() => shared.onNewWorktree(pl)}
    />
  );

  const localGroup = (
    <div key={pl}>
      <PlaceHeader
        kind={pl}
        name={main}
        // One branch for all repositories: the branch, with its picker, stands in for the name, like a worktree's.
        title={split ? undefined : picker(undefined, true)}
        tooltip={[
          pl === 'cloud'
            ? "Cloud · the project's cloud machine"
            : `Local · ${folder ? displayPath(folder) : "the project's folders"}`,
          pl === 'cloud'
            ? 'Its own checkout, kept between threads. Threads here run on the machine.'
            : 'Your own checkout: what your terminal and editor see.',
          ...(repos.length
            ? repos.map(repoLine)
            : [
                localBranch
                  ? `On ${localBranch}.`
                  : 'Not on a branch (detached HEAD).',
              ]),
        ].join('\n')}
        branch={
          // Repositories on different branches get a line and a picker each under the name.
          split && (
            <div className="flex min-w-0 flex-col">
              {repos.map(r => picker(r))}
            </div>
          )
        }
        {...foldOf(pl, mainThreads)}
        status={status?.current}
        base={localBase}
        merged={false}
        onConflicts={openConflicts && (() => openConflicts(null, pl))}
        onNewThread={localNewThread}
        menu={mainMenu({
          project,
          placement: pl,
          status,
          branch: localBranch,
          base: localBase,
          busy,
          run,
          mergeBlocked: worktrees.some(stuck),
          folder,
          openTerminal: openTerminal?.(null),
          cloudItems,
          openConflicts: openConflicts && (() => openConflicts(null, pl)),
          onNewThread: localNewThread,
          onNewWorktree: () => shared.onNewWorktree(pl),
          onPull: branch => void git.pullLocal(branch, pl),
        })}
      />
      <ul>
        <ThreadList
          {...listProps}
          threads={shown(pl, mainThreads)}
          worktreeId={null}
          emptyHint={!folds.has(pl)}
          drafting={
            shared.drafting &&
            !shared.draftWorktree &&
            shared.draftingCloud === (pl === 'cloud')
          }
          depth={1}
        />
      </ul>
    </div>
  );

  // Worktrees follow Local in the order they were made, so a new one doesn't reshuffle the others.
  const worktreeGroups = [...worktrees]
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(w => {
      const ws = status?.worktrees[w.id];
      const branch = branchesOf(w);
      const base = w.repos[0]?.baseBranch ?? null;
      const own = threads.filter(t => t.worktreeId === w.id);
      // Nothing left that its base lacks, after threads worked in it: a fresh worktree with no threads isn't "merged".
      const merged =
        !!base &&
        !!ws &&
        !ws.missing &&
        ws.ahead === 0 &&
        ws.dirty === 0 &&
        !hasConflicts(ws) &&
        own.length > 0;

      const blocked = stuck(w);
      const last = Math.max(0, ...own.map(t => t.updatedAt));
      const going = removing === w.id;

      return (
        <div key={w.id}>
          <PlaceHeader
            kind="worktree"
            name={w.name}
            tooltip={[
              `${w.name} · worktree`,
              'A separate folder n8n Loop keeps for its threads.',
              ...(ws?.repos
                ? ws.repos.map(
                    r =>
                      `${repoLine(r)}${r.baseBranch ? `, made from ${r.baseBranch}` : ''}`,
                  )
                : [
                    `On ${branch}${base && base !== defaultBranch ? `, made from ${base}` : ''}.`,
                  ]),
              own.length
                ? `${own.length} ${own.length === 1 ? 'thread' : 'threads'}, last active ${relativeTime(last)}`
                : 'No threads yet',
            ].join('\n')}
            branch={worktreeBranch(w, branch, base)}
            removing={
              going && (
                <RemovingLine
                  name={w.name}
                  branch={branch}
                  folders={w.repos.length}
                  threads={own.length}
                  cloud={pl === 'cloud'}
                />
              )
            }
            renaming={renaming === w.id && !going}
            onRename={name => {
              onRenaming(null);
              if (name === null || name === w.name) return;
              void host
                .renameWorktree(project.id, w.id, name)
                .catch(err => git.setNotice({error: ipcErrorMessage(err)}));
            }}
            onStartRename={() => onRenaming(w.id)}
            {...foldOf(w.id, own)}
            status={ws}
            base={base}
            merged={merged}
            problem={
              w.problem ??
              (blocked
                ? `${defaultBranch} is checked out here, so ${main} can't use it`
                : null)
            }
            onConflicts={openConflicts && (() => openConflicts(w.id, pl))}
            onNewThread={() => void host.newThread(project.id, w.id)}
            menu={worktreeMenu({
              project,
              worktree: w,
              branch,
              base,
              defaultBranch,
              busy,
              ws,
              run,
              own,
              merged,
              blocked,
              placement: pl,
              onRename: () => onRenaming(w.id),
              onRemoving,
              openConflicts: openConflicts && (() => openConflicts(w.id, pl)),
              openTerminal: pl === 'local' ? openTerminal?.(w.id) : undefined,
            })}
          />
          {blocked && localBranch && (
            <RepairCard
              text={`${defaultBranch} is checked out in this worktree, so ${main} can't switch to it or merge into it. Swap them: ${main} takes ${defaultBranch} and this worktree takes ${localBranch}, each with its threads.`}
              action={`Swap with ${main}`}
              disabled={busy}
              onRun={() => void run(() => host.swapWithLocal(project.id, w.id))}
            />
          )}
          <ul
            // Its threads are on their way to the archive.
            className={cn(going && 'pointer-events-none opacity-50')}
            aria-hidden={going || undefined}
          >
            <ThreadList
              {...listProps}
              threads={shown(w.id, own)}
              worktreeId={w.id}
              emptyHint={!folds.has(w.id)}
              drafting={shared.drafting && shared.draftWorktree === w.id}
              depth={1}
            />
          </ul>
        </div>
      );
    });

  return (
    <>
      {localGroup}
      {worktreeGroups}
    </>
  );
}

/**
 * Cloud before it's set up: one row, whose new thread opens the page that sets it up (or, while it's being set up,
 * the setup thread).
 */
export function CloudSetupPlace({
  shared,
  cloudAvailable,
  onOpenCloudSettings,
}: {
  shared: PlaceShared;
  /** A cloud provider is connected, so a thread can set Cloud up. */
  cloudAvailable: boolean;
  onOpenCloudSettings?: () => void;
}): ReactNode {
  const {project, threads, foldOf, shown} = shared;
  const cloudState = project.cloud?.state ?? null;
  // While it's being set up, the setup thread is the one to watch.
  const cloudNewThread = () =>
    project.cloud?.setupThreadId
      ? void host.openThread(project.cloud.setupThreadId)
      : cloudAvailable
        ? void host.newThread(project.id, undefined, 'cloud')
        : onOpenCloudSettings?.();

  const cloudMain = threads.filter(
    t => t.placement === 'cloud' && t.worktreeId === null,
  );

  return (
    <div>
      <PlaceHeader
        kind="cloud"
        name="Cloud"
        tooltip={[
          "Cloud · the project's cloud machine",
          cloudState === 'setting-up'
            ? 'Being set up: a thread is getting the machine ready.'
            : cloudAvailable
              ? 'Not set up yet. Start a thread here to set it up.'
              : 'Not set up yet: connect a cloud provider in Settings → Cloud.',
        ].join('\n')}
        branch={
          <span className={cn(BRANCH_LINE, 'text-muted-soft')}>
            {cloudState === 'setting-up' && (
              <SpinnerIcon size={10} className="shrink-0" />
            )}
            <span className="min-w-0 truncate">
              {cloudState === 'setting-up' ? 'Setting up…' : 'Not set up'}
            </span>
          </span>
        }
        {...foldOf('cloud', cloudMain)}
        base={null}
        merged={false}
        onNewThread={cloudNewThread}
        menu={
          <DropdownMenuItem
            disabled={!onOpenCloudSettings}
            onClick={() => onOpenCloudSettings?.()}
          >
            <CloudIcon size={13} />
            Cloud settings
          </DropdownMenuItem>
        }
      />
      <ul>
        <ThreadList
          project={project}
          threads={shown('cloud', cloudMain)}
          worktreeId={null}
          drafting={
            shared.drafting && !shared.draftWorktree && shared.draftingCloud
          }
          depth={1}
          activeThreadId={shared.activeThreadId}
          onOpenThread={shared.onOpenThread}
          onMore={shared.onMore}
        />
      </ul>
    </div>
  );
}

/**
 * A worktree's branch and the branch it was made from, which it's measured and merged against. A worktree named after
 * its branch doesn't need the branch twice, so it shows only where it came from. Repositories that differ in branch or
 * base get a line each. Nothing (a falsy value) when there's nothing to add, so the header stays on one line.
 */
function worktreeBranch(
  w: Worktree,
  branch: string,
  base: string | null,
): ReactNode {
  if (new Set(w.repos.map(r => `${r.branch}\0${r.baseBranch}`)).size > 1)
    return (
      <div className="flex min-w-0 flex-col">
        {w.repos.map(r => (
          <span
            key={r.path}
            className={cn(BRANCH_LINE, 'text-muted-soft')}
            title={`${repoName(r)}: on ${r.branch}${r.baseBranch ? `, made from ${r.baseBranch}` : ''}`}
          >
            <span className="shrink-0">{repoName(r)}</span>
            {r.branch !== w.name && (
              <span className="min-w-0 shrink-[4] truncate text-muted-ink">
                {r.branch}
              </span>
            )}
            {r.baseBranch && (
              <span className="min-w-0 truncate">from {r.baseBranch}</span>
            )}
          </span>
        ))}
      </div>
    );

  return (
    (w.name !== branch || base) && (
      <span
        className={cn(BRANCH_LINE, 'text-muted-soft')}
        title={`On ${branch}${base ? `, made from ${base}` : ''}`}
      >
        <GitBranchIcon size={10} className="shrink-0" />
        {/* The branch gives way first, and faster; where it came from is the short, stable part. A max
        width in % would resolve against this content-sized line and truncate it for no reason. */}
        {w.name !== branch && (
          <span className="min-w-0 shrink-[4] truncate">{branch}</span>
        )}
        {w.name !== branch && base && <span className="shrink-0">·</span>}
        {base && <span className="min-w-0 truncate">from {base}</span>}
      </span>
    )
  );
}

/** A worktree being removed, in place of its branch line: a spinner, with what's happening on hover. */
function RemovingLine({
  name,
  branch,
  folders,
  threads,
  cloud,
}: {
  name: string;
  branch: string;
  folders: number;
  threads: number;
  cloud: boolean;
}) {
  const steps = [
    `Deleting its ${folders > 1 ? `${folders} folders` : 'folder'}${cloud ? ' from Cloud' : ''}`,
    `Deleting the ${branch} branch, unless it has unmerged work`,
    ...(threads
      ? [`Archiving its ${threads === 1 ? 'thread' : `${threads} threads`}`]
      : []),
  ];

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="status"
            className={cn(BRANCH_LINE, 'cursor-default text-muted-soft')}
          />
        }
      >
        <SpinnerIcon size={10} className="shrink-0" />
        <span className="min-w-0 truncate">Removing…</span>
      </TooltipTrigger>
      <TooltipContent
        // Centred on the line: the shared tooltip pins a side arrow to the popup's middle.
        side="right"
        className="flex-col items-start gap-0.5 py-2"
      >
        <span className="font-medium">Removing {name}</span>
        {steps.map(step => (
          <span key={step}>{step}</span>
        ))}
        <span className="opacity-70">
          A big checkout can take a little while.
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

/** Something to fix in a project's layout, under the place it concerns, with the one action that fixes it. */
function RepairCard({
  text,
  action,
  disabled,
  onRun,
}: {
  text: string;
  action: string;
  disabled: boolean;
  onRun: () => void;
}) {
  return (
    <div className="my-1 mr-1 ml-[26px] rounded-(--radius-sm) border border-hairline-soft bg-surface-card px-2 py-1.5 type-caption text-body-strong">
      <p>{text}</p>
      <button
        type="button"
        disabled={disabled}
        onClick={onRun}
        className="mt-1.5 cursor-pointer rounded-(--radius-xs) border border-hairline-soft bg-surface px-2 py-0.5 text-ink transition-colors hover:bg-hairline-soft disabled:cursor-default disabled:opacity-50"
      >
        {action}
      </button>
    </div>
  );
}

/** A place's threads, newest first, with "N more" past the limit, or what to show when it has none. */
export function ThreadList({
  project,
  threads,
  worktreeId,
  drafting,
  depth,
  emptyHint = false,
  activeThreadId,
  onOpenThread,
  onMore,
}: {
  project: Project;
  threads: ThreadSummary[];
  worktreeId: string | null;
  drafting: boolean;
  depth: 0 | 1;
  /** Under an unfolded place's row: a quiet line saying it has no threads yet, so the place doesn't look cut off. */
  emptyHint?: boolean;
  activeThreadId: string | null;
  onOpenThread?: () => void;
  onMore: () => void;
}): ReactNode {
  // Indented by margin, like ThreadRow, so a fill starts just before the text rather than under the header's icon.
  const indent = depth ? 'ml-[22px]' : undefined;
  const pad = depth ? 'pl-2' : 'pl-[11px]';
  // Newest first by creation, so a thread keeps its place when it gets new activity.
  const ordered = [...threads].sort((a, b) => b.createdAt - a.createdAt);

  return (
    <>
      {ordered.slice(0, THREAD_LIMIT).map(thread => (
        <ThreadRow
          key={thread.id}
          thread={thread}
          active={activeThreadId === thread.id}
          onOpen={onOpenThread}
          depth={depth}
        />
      ))}
      {threads.length > THREAD_LIMIT && (
        <li className={indent}>
          <button
            type="button"
            className={cn(
              'flex h-6 w-full cursor-pointer items-center gap-1 rounded-(--radius-sm) pr-2 text-left type-caption text-muted-soft hover:bg-surface-card hover:text-ink',
              pad,
            )}
            title="See all threads in project settings"
            onClick={onMore}
          >
            {threads.length - THREAD_LIMIT} more
            <ChevronRightIcon size={9} />
          </button>
        </li>
      )}
      {/* Under a place's row, its compose button starts a thread; only an ungrouped project needs a row for it. */}
      {threads.length === 0 && !drafting && depth === 0 && (
        <li>
          <button
            type="button"
            className={cn(
              'h-7 w-full cursor-pointer rounded-(--radius-sm) pr-2 text-left type-small text-muted-ink hover:bg-surface-card hover:text-ink',
              pad,
            )}
            onClick={() =>
              void host.newThread(project.id, worktreeId ?? undefined)
            }
          >
            Start a thread
          </button>
        </li>
      )}
      {/* While the new thread view is open, "Start a thread" would point at the page already shown: say it's empty instead. */}
      {threads.length === 0 &&
        ((!drafting && depth === 1 && emptyHint) ||
          (drafting && depth === 0)) && (
          <li
            className={cn(
              'flex h-6 items-center pr-2 type-caption text-muted-soft select-none',
              indent,
              pad,
            )}
          >
            No threads yet
          </li>
        )}
    </>
  );
}
