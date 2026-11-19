import type {
  BranchStatus,
  GitJob,
  GitJobOutcome,
  RepoBranchStatus,
  LocalBranch,
  MergeBlocked,
  Placement,
  Project,
  ThreadSummary,
  Workspace,
  Worktree,
  WorktreeResult,
  WorktreeStatus,
} from '@n8n-loop/protocol/host-api/types';
import {
  ArrowDownToLineIcon,
  ChevronDownIcon,
  ClockIcon,
  CopyIcon,
  FileDiffIcon,
  FolderOpenIcon,
  CloudIcon,
  GitBranchIcon,
  GitForkIcon,
  GitMergeIcon,
  GlobeIcon,
  KeyRoundIcon,
  LaptopIcon,
  RefreshCwIcon,
  LayersIcon,
} from 'lucide-react';
import {type ReactNode, useCallback, useEffect, useRef, useState} from 'react';

import {
  AlertIcon,
  CheckIcon,
  ChevronRightIcon,
  ComposeIcon,
  MoreIcon,
  PencilIcon,
  PlusIcon,
  SpinnerIcon,
  TrashIcon,
} from '@/components/icons';
import {
  CommandFooter,
  CommandLabel,
  CommandNote,
  CommandSearch,
  commandPanelClass,
} from '@/components/ui/command';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {menuItemClass} from '@/components/ui/menu-styles';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {CloudPreviewDialog, CloudSecretsDialog} from '@/features/home';
import type {ProjectTabId} from '@/features/projects';
import {host, local as localApi} from '@/lib/host';
import {
  dismissNotice,
  type NoticeAction,
  type NoticeOptions,
  showNotice,
} from '@/lib/notify';
import {relativeTime} from '@/lib/relative-time';
import {cn} from '@/lib/utils';

import {
  setShownPlaces,
  setSwitchable,
  toggleFolded,
  useFolded,
  useMachineSide,
} from './machine-side';
import {sideNeed} from './machine-switch';
import {NewWorktreeDialog} from './new-worktree-dialog';
import {
  SidebarAction,
  SidebarMeta,
  SidebarRow,
  SidebarRowActions,
} from './sidebar-parts';
import {ThreadRow} from './thread-row';

const THREAD_LIMIT = 5;
/** A branch, as a caption on its own line under a place's name. */
/** A repository's folder name, from its path. */
const repoName = (r: {path: string}) =>
  r.path.split(/[\\/]/).filter(Boolean).pop() ?? r.path;

const BRANCH_LINE =
  'flex max-w-full min-w-0 items-center gap-1 self-start type-caption leading-4';

/** A folder as the user would type it in a terminal, with the home folder as ~. */
const displayPath = (path: string) =>
  path.replace(/^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/, '~');

/** Electron prefixes errors thrown in main; the message after it is the one meant for the user. */
const cleanError = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

/** A worktree's branches, each once: one per repository, usually all the same. */
/** A repository's state as a tooltip line, e.g. "rokura: feat/x, 3 ahead, 2 uncommitted". */
const repoLine = (r: RepoBranchStatus) =>
  [
    `${r.name}: ${r.branch ?? 'detached HEAD'}`,
    r.ahead ? `${r.ahead} ahead` : '',
    r.dirty ? `${r.dirty} uncommitted` : '',
  ]
    .filter(Boolean)
    .join(', ');

const branchesOf = (w: Worktree) =>
  [...new Set(w.repos.map(r => r.branch))].join(', ');

interface Notice {
  result?: WorktreeResult;
  error?: string;
  /** The place the action was on (null for Local); where the agent is sent to resolve conflicts. */
  worktreeId?: string | null;
  /** The conflicts are in the main checkout (Local's, or Cloud's), as after a merge into the default branch. */
  inLocal?: boolean;
  /** The machine the action was on, so the agent is sent to the right one. */
  placement?: Placement;
  /** How to run the action again once the user agrees to what blocked it. */
  again?: Again;
}

/** A merge or update that can be run again with the go-ahead a blocked result asked for. */
interface Again {
  verb: 'merge' | 'update';
  run: (blocked: MergeBlocked) => Promise<WorktreeResult>;
}

type Run = (
  fn: () => Promise<WorktreeResult>,
  worktreeId?: string | null,
  inLocal?: boolean,
  again?: Again,
  placement?: Placement,
) => Promise<void>;

/**
 * A project's threads. A thread belongs to a place: Local, the project's own folders, or one of its worktrees. For a
 * git project each place gets a row with the branch it has checked out and how it stands, its threads under it.
 */
export function ProjectThreads({
  project,
  workspace,
  open,
  onEditProject,
  onOpenThread,
  onOpenConflicts,
  onOpenTerminal,
  onOpenCloudSettings,
}: {
  project: Project;
  workspace: Workspace;
  open: boolean;
  onEditProject: (project: Project, tab?: ProjectTabId) => void;
  onOpenThread?: () => void;
  onOpenConflicts?: (place: {
    projectId: string;
    worktreeId: string | null;
    placement?: Placement;
  }) => void;
  /** Goes to a place and brings a terminal tab there to the front. */
  onOpenTerminal?: (place: {
    projectId: string;
    worktreeId: string | null;
  }) => void;
  /** Opens Settings → Cloud, where the cloud sandbox is set up. */
  onOpenCloudSettings?: () => void;
}) {
  /** Opens the conflicts page for Local (null) or a worktree, when the app offers one. */
  const openConflicts = onOpenConflicts
    ? (worktreeId: string | null, placement?: Placement) =>
        onOpenConflicts({
          projectId: project.id,
          worktreeId,
          ...(placement === 'cloud' && {placement}),
        })
    : undefined;

  /** Opens a terminal tab in Local (null) or a worktree, when the app offers them. */
  const openTerminal = onOpenTerminal
    ? (worktreeId: string | null) => () =>
        onOpenTerminal({projectId: project.id, worktreeId})
    : undefined;

  const active = workspace.activeProjectId === project.id;
  // Automation runs live in the Inbox and on their automation's page; a fork of one is a thread of its own and shows.
  const threads = workspace.threads.filter(
    t => t.projectId === project.id && !t.archivedAt && !t.automationId,
  );

  const drafting = active && workspace.activeThreadId === null;
  const draftWorktree = workspace.activeWorktreeId;
  const draftingCloud = workspace.activePlacement === 'cloud';

  // Anything that changes a place's state: a turn finishing, a worktree added or removed. Running threads only count
  // once they settle, so a burst of agents starting doesn't ask git again for every one of them.
  const signature = [
    project.worktrees.map(w => w.id).join(),
    ...threads
      .filter(t => t.status !== 'running')
      .map(t => `${t.id}${t.status}${t.updatedAt}`),
  ].join('|');

  const [localStatus, reloadLocal] = useWorktreeStatus(
    project.id,
    open,
    signature,
    'local',
  );

  // Cloud's state is read from the project's machine, so only once Cloud is set up.
  const [cloudStatus, reloadCloud] = useWorktreeStatus(
    project.id,
    open && project.cloud?.state === 'ready',
    signature,
    'cloud',
  );

  const reload = () => Promise.all([reloadLocal(), reloadCloud()]);
  /** A git change (worktree create/remove, switch, merge…) is running. Only the actions that would race it are
   * disabled; threads and the rest of the sidebar stay usable. */
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** The machine a new worktree is being named for, or null. */
  const [naming, setNaming] = useState<Placement | null>(null);
  const [editingSecrets, setEditingSecrets] = useState(false);
  const [openingPreview, setOpeningPreview] = useState(false);
  /** The worktree whose name is being edited in place. */
  const [renaming, setRenaming] = useState<string | null>(null);
  /** The worktree being removed: its row says so until it's gone (or the removal failed). */
  const [removing, setRemoving] = useState<string | null>(null);
  /** The machine whose places show: this computer's or Cloud's. */
  const [side, setSide] = useMachineSide(project.id);

  // Opening a thread (or starting one) on the other machine brings its side into view, so it's never hidden.
  const activeSide: Placement | null = active
    ? (workspace.threads.find(t => t.id === workspace.activeThreadId)
        ?.placement ??
      (workspace.activeThreadId === null ? workspace.activePlacement : null) ??
      'local')
    : null;

  useEffect(() => {
    if (activeSide) setSide(activeSide === 'cloud' ? 'cloud' : 'local');
  }, [activeSide, workspace.activeThreadId, setSide]);

  const run: Run = async (
    fn,
    worktreeId = null,
    inLocal = false,
    again,
    placement = 'local',
  ) => {
    setBusy(true);

    try {
      setNotice({result: await fn(), worktreeId, inLocal, again, placement});
    } catch (err) {
      setNotice({error: cleanError(err)});
    } finally {
      await reload();
      setBusy(false);
    }
  };

  // A queued git change ran: its result shows like any git action's, with the same ways through a block or conflicts.
  useEffect(
    () =>
      host.onGitJobFinished(({job, result, error}: GitJobOutcome) => {
        if (job.projectId !== project.id) return;
        const {worktreeId, placement} = job;
        const sync = (commit: boolean) =>
          worktreeId
            ? host.syncWorktree(project.id, worktreeId, {
                strategy: 'merge',
                commit,
              })
            : host.syncCurrent(
                project.id,
                {strategy: 'merge', commit},
                placement,
              );

        setNotice(
          error !== null || !result
            ? {error: error ?? 'The git change failed.'}
            : {
                result,
                worktreeId,
                inLocal: worktreeId === null,
                placement,
                ...(job.kind === 'update' && {
                  again: {verb: 'update', run: b => sync(b.commit)},
                }),
              },
        );

        void reload();
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload reads the latest status hooks
    [project.id],
  );

  const grouped = localStatus?.git === true || project.worktrees.length > 0;
  // Cloud works on a clone of the project's git repository, so only a git project has a side to switch to.
  const switchable = localStatus?.git === true;

  useEffect(() => {
    setSwitchable(project.id, switchable);
  }, [project.id, switchable]);

  const folds = useFolded(project.id);
  const shownSide: Placement =
    switchable && side === 'cloud' ? 'cloud' : 'local';

  // The places on show, for the project menu's fold all: the main checkout and its worktrees.
  const placeKeys = grouped
    ? [
        shownSide,
        ...(shownSide === 'local' || project.cloud?.state === 'ready'
          ? project.worktrees
              .filter(w => (w.placement ?? 'local') === shownSide)
              .map(w => w.id)
          : []),
      ].join('\0')
    : '';

  useEffect(() => {
    setShownPlaces(project.id, placeKeys ? placeKeys.split('\0') : []);
  }, [project.id, placeKeys]);

  /** A place's fold, for its header, and the git changes waiting there. */
  const foldOf = (key: string, own: ThreadSummary[]) => ({
    folded: folds.has(key),
    onToggleFold: () => toggleFolded(project.id, key),
    threads: own,
    jobs: workspace.gitJobs.filter(
      j =>
        j.projectId === project.id &&
        (key === 'local' || key === 'cloud'
          ? j.worktreeId === null && j.placement === key
          : j.worktreeId === key),
    ),
  });

  /** A folded place still lists the open thread, so it's never hidden. */
  const shown = (key: string, own: ThreadSummary[]) =>
    folds.has(key) ? own.filter(t => t.id === workspace.activeThreadId) : own;

  if (!open) return null;

  if (!grouped) {
    return (
      <ul className="mt-0.5">
        <ThreadList
          project={project}
          threads={threads}
          worktreeId={null}
          drafting={drafting && !draftWorktree}
          depth={0}
          activeThreadId={workspace.activeThreadId}
          onOpenThread={onOpenThread}
          onMore={() => onEditProject(project, 'threads')}
        />
      </ul>
    );
  }

  /** The project's first folder: Local's path, where its terminal opens. */
  const folder = project.sources.find(a => a.kind === 'folder')?.path ?? null;

  /** Goes to a worktree: its latest thread, or a new one there when it has none. */
  const goTo = async (worktreeId: string) => {
    const own = threads.filter(t => t.worktreeId === worktreeId);
    const latest = own.reduce<ThreadSummary | null>(
      (a, t) => (!a || t.updatedAt > a.updatedAt ? t : a),
      null,
    );

    if (latest) await host.openThread(latest.id);
    else await host.newThread(project.id, worktreeId);
  };

  /** Opens a thread where the conflicts are (a worktree, or a main checkout with null) and asks the agent to fix them. */
  const askAgent = async (worktreeId: string | null, pl: Placement) => {
    const latest = threads.find(
      t =>
        t.worktreeId === worktreeId &&
        (worktreeId !== null || t.placement === pl),
    );

    if (latest) await host.openThread(latest.id);
    else await host.newThread(project.id, worktreeId ?? undefined, pl);
    await host.sendMessage({
      text: "A merge or rebase here hit conflicts. Resolve them: look at `git status`, fix each conflicted file, stage them and finish the merge or rebase. Don't discard either side's changes without saying so.",
      attachments: [],
    });

    setNotice(null);
  };

  /** Pulls a main checkout's branch; if git fails, hands the error to the agent in a new thread there instead of a notice. */
  const pullLocal = async (branch: string, pl: Placement) => {
    const main = pl === 'cloud' ? 'Cloud' : 'Local';
    setBusy(true);
    let problem: string | null = null;

    try {
      const result = await host.pullCurrent(project.id, pl);
      const warnings = result.warnings ?? [];
      if (warnings.length && !result.conflicts?.length)
        problem = warnings.join('\n\n');
      else setNotice({result, worktreeId: null, inLocal: true, placement: pl});
    } catch (err) {
      problem = cleanError(err);
    } finally {
      await reload();
      setBusy(false);
    }

    if (problem === null) return;
    setNotice(null);
    await host.newThread(project.id, undefined, pl);
    await host.sendMessage({
      text: [
        `Pulling \`${branch}\` in ${main} (\`git pull --rebase --autostash\`) failed:`,
        '```',
        problem,
        '```',
        'Work out why and get the branch up to date with its remote. If it needs a merge or rebase, or anything that could drop local or remote commits, explain the options and ask before doing it.',
      ].join('\n'),
      attachments: [],
    });
  };

  /** Hands a git job in a main checkout to the agent, in a new thread there. */
  const askAgentHere = async (pl: Placement, text: string) => {
    setNotice(null);
    await host.newThread(project.id, undefined, pl);
    await host.sendMessage({text, attachments: []});
  };

  /** Checks a branch out in a main checkout; if git refuses (a clash with uncommitted work…), the agent takes over. */
  const switchLocal = async (
    pl: Placement,
    branch: string,
    repo?: string,
    create?: boolean,
  ) => {
    const main = pl === 'cloud' ? 'Cloud' : 'Local';
    setBusy(true);
    let problem: string | null = null;

    try {
      const result = await host.checkoutLocal(
        project.id,
        branch,
        pl,
        repo,
        create,
      );

      setNotice({result, worktreeId: null, inLocal: false, placement: pl});
    } catch (err) {
      problem = cleanError(err);
    } finally {
      await reload();
      setBusy(false);
    }

    if (problem === null) return;
    await askAgentHere(
      pl,
      [
        `Switching ${main} to \`${branch}\` (\`git checkout ${create ? '-b ' : ''}${branch}\`) failed:`,
        '```',
        problem,
        '```',
        `Work out why, then lay out the ways to get ${main} onto \`${branch}\` (e.g. stash the changes, commit them, or bring them along and resolve the clash) and ask which I want before doing anything that could lose work. Then do it.`,
      ].join('\n'),
    );
  };

  /**
   * A main checkout and its worktrees: Local's on this computer, or Cloud's on the project's machine. Cloud mirrors
   * Local, so both are drawn by the same code; only the machine (and what only a folder here can do) differs.
   */
  const tree = (pl: Placement) => {
    const status = pl === 'local' ? localStatus : cloudStatus;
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
          void switchLocal(pl, branch, repo?.name, create)
        }
        onAgent={text => void askAgentHere(pl, text)}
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
          if (w) void goTo(w.id);
        }}
        onNewWorktree={() => setNaming(pl)}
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
          menu={
            <>
              <DropdownMenuItem onClick={localNewThread}>
                <ComposeIcon size={13} />
                New thread
              </DropdownMenuItem>
              <DropdownMenuItem disabled={busy} onClick={() => setNaming(pl)}>
                <PlusIcon size={13} />
                New worktree…
              </DropdownMenuItem>
              {localBranch && (
                <DropdownMenuItem
                  disabled={busy}
                  onClick={() => void pullLocal(localBranch, pl)}
                >
                  <ArrowDownToLineIcon size={13} />
                  Pull {localBranch}
                </DropdownMenuItem>
              )}
              {pl === 'local' &&
                placeItems(project.id, null, folder, openTerminal?.(null))}
              {pl === 'cloud' && cloudItems}
              {openConflicts && status && hasConflicts(status.current) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => openConflicts(null, pl)}>
                    <GitMergeIcon size={13} />
                    Resolve conflicts…
                  </DropdownMenuItem>
                </>
              )}
              {localBranch && localBase && status && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={busy || status.current.behind === 0}
                    onClick={() => {
                      // Conflicts land in the main checkout, which is where the agent is sent to resolve them.
                      const sync = (commit: boolean) =>
                        host.syncCurrent(
                          project.id,
                          {
                            strategy: 'merge',
                            commit,
                          },
                          pl,
                        );

                      void run(
                        () => sync(false),
                        null,
                        true,
                        {
                          verb: 'update',
                          run: b => sync(b.commit),
                        },
                        pl,
                      );
                    }}
                  >
                    <RefreshCwIcon size={13} />
                    Update from {localBase}
                    {status.current.behind
                      ? ` (${status.current.behind} new)`
                      : ''}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={
                      busy ||
                      status.current.ahead === 0 ||
                      worktrees.some(stuck)
                    }
                    onClick={() => {
                      if (
                        !confirm(
                          `Merge ${localBranch} into ${localBase}?\n${main} switches to ${localBase} for the merge and stays on it.`,
                        )
                      )
                        return;
                      const merge = (commit: boolean) =>
                        host.mergeCurrent(project.id, {commit}, pl);

                      void run(
                        () => merge(false),
                        null,
                        true,
                        {
                          verb: 'merge',
                          run: b => merge(b.commit),
                        },
                        pl,
                      );
                    }}
                  >
                    <GitMergeIcon size={13} />
                    Merge into {localBase}
                  </DropdownMenuItem>
                </>
              )}
            </>
          }
        />
        <ul>
          <ThreadList
            project={project}
            threads={shown(pl, mainThreads)}
            worktreeId={null}
            emptyHint={!folds.has(pl)}
            drafting={
              drafting && !draftWorktree && draftingCloud === (pl === 'cloud')
            }
            depth={1}
            activeThreadId={workspace.activeThreadId}
            onOpenThread={onOpenThread}
            onMore={() => onEditProject(project, 'threads')}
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
              branch={
                // Its branch and the branch it was made from, which it's measured and merged against. A worktree named
                // after its branch doesn't need the branch twice, so it shows only where it came from. Repositories that
                // differ in branch or base get a line each.
                new Set(w.repos.map(r => `${r.branch}\0${r.baseBranch}`)).size >
                1 ? (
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
                          <span className="min-w-0 truncate">
                            from {r.baseBranch}
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                ) : (
                  (w.name !== branch || base) && (
                    <span
                      className={cn(BRANCH_LINE, 'text-muted-soft')}
                      title={`On ${branch}${base ? `, made from ${base}` : ''}`}
                    >
                      <GitBranchIcon size={10} className="shrink-0" />
                      {/* The branch gives way first, and faster; where it came from is the short, stable part. A max
                      width in % would resolve against this content-sized line and truncate it for no reason. */}
                      {w.name !== branch && (
                        <span className="min-w-0 shrink-[4] truncate">
                          {branch}
                        </span>
                      )}
                      {w.name !== branch && base && (
                        <span className="shrink-0">·</span>
                      )}
                      {base && (
                        <span className="min-w-0 truncate">from {base}</span>
                      )}
                    </span>
                  )
                )
              }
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
                setRenaming(null);
                if (name === null || name === w.name) return;
                void host
                  .renameWorktree(project.id, w.id, name)
                  .catch(err => setNotice({error: cleanError(err)}));
              }}
              onStartRename={() => setRenaming(w.id)}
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
                onRename: () => setRenaming(w.id),
                onRemoving: setRemoving,
                openConflicts: openConflicts && (() => openConflicts(w.id, pl)),
                openTerminal: pl === 'local' ? openTerminal?.(w.id) : undefined,
              })}
            />
            {blocked && localBranch && (
              <RepairCard
                text={`${defaultBranch} is checked out in this worktree, so ${main} can't switch to it or merge into it. Swap them: ${main} takes ${defaultBranch} and this worktree takes ${localBranch}, each with its threads.`}
                action={`Swap with ${main}`}
                disabled={busy}
                onRun={() =>
                  void run(() => host.swapWithLocal(project.id, w.id))
                }
              />
            )}
            <ul
              // Its threads are on their way to the archive.
              className={cn(going && 'pointer-events-none opacity-50')}
              aria-hidden={going || undefined}
            >
              <ThreadList
                project={project}
                threads={shown(w.id, own)}
                worktreeId={w.id}
                emptyHint={!folds.has(w.id)}
                drafting={drafting && draftWorktree === w.id}
                depth={1}
                activeThreadId={workspace.activeThreadId}
                onOpenThread={onOpenThread}
                onMore={() => onEditProject(project, 'threads')}
              />
            </ul>
          </div>
        );
      });

    return [localGroup, ...worktreeGroups];
  };

  /** Cloud's own menu items, where Local has its folder's (terminal, Finder, path). */
  const cloudItems = (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        // A server the agent started on the machine, reached through the provider's forwarded URL.
        onClick={() => setOpeningPreview(true)}
      >
        <GlobeIcon size={13} />
        Open preview…
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => setEditingSecrets(true)}>
        <KeyRoundIcon size={13} />
        Secret files…
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!onOpenCloudSettings}
        onClick={() => onOpenCloudSettings?.()}
      >
        <CloudIcon size={13} />
        Cloud settings
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        variant="destructive"
        disabled={busy}
        onClick={() => {
          if (
            !window.confirm(
              `Reset ${project.name}'s Cloud?\nIts machine, Cloud's checkout and every cloud worktree are deleted, with any work not pushed or brought to this computer. Threads stay, and the next Cloud thread sets it up again.`,
            )
          )
            return;
          void host
            .resetCloud(project.id)
            .catch(err => setNotice({error: cleanError(err)}));
        }}
      >
        <TrashIcon size={13} />
        Reset cloud
      </DropdownMenuItem>
    </>
  );

  // Cloud works on a clone of the project's git repository, so a project without one has no Cloud. Until it's set up
  // it's one row: a new thread there opens the page that sets it up.
  const cloudAvailable = workspace.placements.includes('cloud');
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

  const cloudNodes =
    localStatus?.git !== true
      ? []
      : cloudState === 'ready'
        ? tree('cloud')
        : [
            <div key="cloud">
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
                      {cloudState === 'setting-up'
                        ? 'Setting up…'
                        : 'Not set up'}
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
                  drafting={drafting && !draftWorktree && draftingCloud}
                  depth={1}
                  activeThreadId={workspace.activeThreadId}
                  onOpenThread={onOpenThread}
                  onMore={() => onEditProject(project, 'threads')}
                />
              </ul>
            </div>,
          ];

  const nodes = !switchable || side === 'local' ? tree('local') : cloudNodes;

  return (
    <div className="mt-0.5 space-y-1">
      <div className="space-y-1" aria-busy={busy}>
        {nodes}
        {/* A worktree being removed says so on its own row. */}
        {busy && !removing && (
          <div
            role="status"
            className="flex items-center gap-1.5 px-2 py-1 text-xs text-muted-ink"
          >
            <SpinnerIcon size={12} />
            Working…
          </div>
        )}
      </div>

      {editingSecrets && (
        <CloudSecretsDialog
          project={project}
          onClose={() => setEditingSecrets(false)}
        />
      )}

      {openingPreview && (
        <CloudPreviewDialog
          project={project}
          onClose={() => setOpeningPreview(false)}
        />
      )}

      {naming && (
        <NewWorktreeDialog
          projectId={project.id}
          placement={naming}
          current={
            (naming === 'cloud' ? cloudStatus : localStatus)?.branch ?? null
          }
          onClose={() => setNaming(null)}
          onCreate={async input => {
            // Errors stay in the dialog, so the user can fix the name or pick another branch.
            // The dialog closes once the worktree exists; refreshing every place's git status can take a while
            // longer (Cloud's especially), so it carries on behind, still holding the git actions that would race it.
            setBusy(true);

            const refresh = () => void reload().finally(() => setBusy(false));

            try {
              setNotice({
                result: await host.createWorktree(project.id, input),
              });
            } finally {
              refresh();
            }
          }}
        />
      )}

      {notice && (
        <GitNotice
          notice={notice}
          onDismiss={gone => setNotice(n => (n === gone ? null : n))}
          onResolve={
            notice.inLocal || notice.worktreeId
              ? () =>
                  void askAgent(
                    notice.inLocal ? null : (notice.worktreeId ?? null),
                    notice.placement ?? 'local',
                  )
              : undefined
          }
          onResolveManually={
            openConflicts && (notice.inLocal || notice.worktreeId)
              ? () => {
                  openConflicts(
                    notice.inLocal ? null : (notice.worktreeId ?? null),
                    notice.placement,
                  );

                  setNotice(null);
                }
              : undefined
          }
          onFix={
            notice.result?.blocked && notice.again
              ? () => {
                  const blocked = notice.result?.blocked;
                  const again = notice.again;
                  if (!blocked || !again) return;
                  void run(
                    () => again.run(blocked),
                    notice.worktreeId,
                    notice.inLocal,
                    again,
                    notice.placement,
                  );
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

function worktreeMenu({
  project,
  worktree,
  branch,
  base,
  defaultBranch,
  busy,
  ws,
  run,
  own,
  merged,
  blocked,
  placement,
  onRename,
  onRemoving,
  openConflicts,
  openTerminal,
}: {
  project: Project;
  worktree: Worktree;
  /** Its branches, as shown. */
  branch: string;
  base: string | null;
  defaultBranch: string | null;
  busy: boolean;
  ws: BranchStatus | undefined;
  run: Run;
  own: ThreadSummary[];
  /** Its work is all in its base, so removing it is the likely next step and comes first. */
  merged: boolean;
  /** It holds the default branch, so nothing can be merged into it until it swaps with Local. */
  blocked: boolean;
  /** The machine it's on. */
  placement: Placement;
  onRename: () => void;
  /** Marks the worktree as being removed (its id), and unmarks it (null) once that's over. */
  onRemoving: (worktreeId: string | null) => void;
  openConflicts?: () => void;
  /** Goes to the worktree and brings a terminal tab there to the front. */
  openTerminal?: () => void;
}) {
  const usable = !busy && !worktree.problem;
  const target = defaultBranch ?? 'the default branch';
  const main = placement === 'cloud' ? 'Cloud' : 'Local';
  // Bringing a Cloud worktree's work here: no push to origin, Cloud is left as it is.
  const move = placement === 'cloud' && (
    <DropdownMenuItem
      disabled={!usable}
      onClick={() =>
        void run(
          () => host.openCloudWorktreeLocally(project.id, worktree.id),
          null,
        )
      }
    >
      <LaptopIcon size={13} />
      Bring commits to this computer
    </DropdownMenuItem>
  );

  const remove = (
    <DropdownMenuItem
      variant="destructive"
      disabled={busy}
      onClick={() => {
        const dirty = ws?.dirty ?? 0;
        const threads =
          own.length === 1
            ? 'Its thread is archived'
            : `Its ${own.length} threads are archived`;

        if (
          !confirm(
            `Remove the ${worktree.name} worktree${placement === 'cloud' ? ' from Cloud' : ''}?\n${own.length ? `${threads}. ` : ''}The ${branch} branch is deleted too, unless it has unmerged work.`,
          )
        )
          return;
        const force = dirty > 0;
        if (
          force &&
          !confirm(
            `It has ${dirty} uncommitted ${dirty === 1 ? 'change' : 'changes'} that will be lost. Remove it anyway?`,
          )
        )
          return;
        // Removing deletes the folder and its branch, which can take a while on a big checkout.
        const progress = showNotice({
          tone: 'busy',
          title: 'Removing worktree',
          lines: ['This might take a few seconds'],
          sticky: true,
        });

        onRemoving(worktree.id);

        // The row stays marked until the sidebar has reloaded, so it never looks idle while it's still listed.
        void run(() =>
          host
            .removeWorktree(project.id, worktree.id, {
              threads: 'archive',
              force,
            })
            .finally(() => dismissNotice(progress)),
        ).finally(() => onRemoving(null));
      }}
    >
      <TrashIcon size={13} />
      Remove worktree…
    </DropdownMenuItem>
  );

  return (
    <>
      <DropdownMenuItem
        onClick={() => void host.newThread(project.id, worktree.id)}
        disabled={!!worktree.problem}
      >
        <ComposeIcon size={13} />
        New thread
      </DropdownMenuItem>
      <DropdownMenuItem onClick={onRename}>
        <PencilIcon size={13} />
        Rename
      </DropdownMenuItem>
      {placement === 'local' &&
        placeItems(
          project.id,
          worktree.id,
          worktree.repos[0]?.path ?? null,
          openTerminal,
        )}
      <DropdownMenuSeparator />
      {move}
      {move && <DropdownMenuSeparator />}
      {merged && (
        <>
          {remove}
          <DropdownMenuSeparator />
        </>
      )}
      {openConflicts && ws && hasConflicts(ws) && (
        <DropdownMenuItem onClick={openConflicts}>
          <GitMergeIcon size={13} />
          Resolve conflicts…
        </DropdownMenuItem>
      )}
      {base && (
        <DropdownMenuItem
          disabled={!usable || ws?.behind === 0}
          onClick={() => {
            const sync = (commit: boolean) =>
              host.syncWorktree(project.id, worktree.id, {
                strategy: 'merge',
                commit,
              });

            void run(
              () => sync(false),
              worktree.id,
              false,
              {
                verb: 'update',
                run: b => sync(b.commit),
              },
              placement,
            );
          }}
        >
          <RefreshCwIcon size={13} />
          Update from {base}
          {ws?.behind ? ` (${ws.behind} new)` : ''}
        </DropdownMenuItem>
      )}
      {!blocked && (
        <DropdownMenuItem
          // `ahead` is counted against the worktree's base, which some worktrees don't have, so only trust a known zero.
          disabled={!usable || (!!base && ws?.ahead === 0)}
          onClick={() => {
            if (
              !confirm(
                `Merge ${branch} into ${target}?\nThe merge happens in ${main}. Then ${worktree.name} is removed and its threads move to ${main}.`,
              )
            )
              return;
            const merge = (b: MergeBlocked) =>
              host.mergeWorktree(project.id, worktree.id, {
                commit: b.commit,
                switchMain: b.switchTo !== null,
              });

            void run(
              () => merge({commit: false, switchTo: null}),
              worktree.id,
              true,
              {
                verb: 'merge',
                run: merge,
              },
              placement,
            );
          }}
        >
          <GitMergeIcon size={13} />
          Merge into {target}
        </DropdownMenuItem>
      )}
      {!merged && (
        <>
          <DropdownMenuSeparator />
          {remove}
        </>
      )}
    </>
  );
}

/** A place's folder: a terminal tab in it, shown in the file manager, or its path to paste somewhere. */
function placeItems(
  projectId: string,
  worktreeId: string | null,
  path: string | null,
  openTerminal?: () => void,
) {
  const local = localApi();
  const reveal = () =>
    void local
      ?.openPlace({projectId, worktreeId}, 'reveal')
      .catch(err => alert(cleanError(err)));

  const files = host.platform === 'darwin' ? 'Finder' : 'file manager';

  return (
    <>
      <DropdownMenuSeparator />
      {openTerminal && (
        <DropdownMenuItem onClick={openTerminal}>
          <LayersIcon size={13} />
          Open Artefacts
        </DropdownMenuItem>
      )}
      {local && (
        <DropdownMenuItem onClick={reveal}>
          <FolderOpenIcon size={13} />
          Reveal in {files}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        disabled={!path}
        onClick={() => path && void navigator.clipboard.writeText(path)}
      >
        <CopyIcon size={13} />
        Copy path
      </DropdownMenuItem>
    </>
  );
}

/** Files conflict, or a merge or rebase waits to be finished. */
const hasConflicts = (s: BranchStatus) => s.conflicts > 0 || s.unfinished;

/** A problem with a place's folder, as a mark on its row; the words are in its tooltip. */
function ProblemMark({text}: {text: string}) {
  return (
    <span
      className="flex shrink-0 items-center text-attention-ink"
      title={text}
      role="img"
      aria-label={text}
    >
      <AlertIcon size={12} />
    </span>
  );
}

/** A place's conflicts, as a badge that opens the page to resolve them. The row's actions cover it on hover. */
function ConflictBadge({
  status,
  label,
  onConflicts,
}: {
  status?: BranchStatus;
  label: string;
  onConflicts?: () => void;
}) {
  if (!status || !hasConflicts(status)) return null;

  return (
    <button
      type="button"
      title={
        status.conflicts
          ? `${status.conflicts} ${status.conflicts === 1 ? 'file has' : 'files have'} conflicts. Resolve them`
          : 'A merge is waiting to be finished'
      }
      aria-label={`Resolve conflicts in ${label}`}
      disabled={!onConflicts}
      onClick={onConflicts}
      className="flex shrink-0 cursor-pointer items-center gap-0.5 rounded-(--radius-xs) px-1 type-caption text-attention-ink tabular-nums hover:bg-hairline-soft"
    >
      <GitMergeIcon size={11} />
      {status.conflicts || '!'}
    </button>
  );
}

function useWorktreeStatus(
  projectId: string,
  enabled: boolean,
  signature: string,
  placement: Placement,
) {
  // Starts from the last status seen, so after a reload the project keeps its shape (Local, branch, badges) while
  // git is asked again, instead of showing a flat list that jumps once the answer lands.
  const cacheKey =
    placement === 'cloud'
      ? `rokura.worktreeStatus.cloud.${projectId}`
      : `rokura.worktreeStatus.${projectId}`;

  const [status, setStatus] = useState<WorktreeStatus | null>(() => {
    try {
      const saved = localStorage.getItem(cacheKey);

      return saved ? (JSON.parse(saved) as WorktreeStatus) : null;
    } catch {
      return null;
    }
  });

  const latest = useRef(0);
  const load = useCallback(async () => {
    // Several loads can be in flight at once; only the newest may land, or an old answer overwrites a new one.
    const id = ++latest.current;
    const next = await host
      .getWorktreeStatus(projectId, placement)
      .catch(() => undefined);

    if (next && id === latest.current) {
      setStatus(next);

      try {
        localStorage.setItem(cacheKey, JSON.stringify(next));
      } catch {
        // A full or unavailable storage only costs the head start on the next reload.
      }
    }
  }, [projectId, cacheKey, placement]);

  // `signature` is what says the places changed. The first load runs at once; later ones wait for the burst to
  // settle, since each one spawns git per worktree.
  const loadedOnce = useRef(false);
  useEffect(() => {
    if (!enabled) return;

    if (!loadedOnce.current) {
      loadedOnce.current = true;
      load();

      return;
    }

    const timer = setTimeout(load, 500);

    return () => clearTimeout(timer);
  }, [enabled, load, signature]);

  useEffect(() => {
    if (!enabled) return;
    // Commits and edits made outside the app show up when the user comes back to it.
    window.addEventListener('focus', load);

    return () => window.removeEventListener('focus', load);
  }, [enabled, load]);

  return [status, load] as const;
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

/**
 * A place's row: Local or a worktree, its name, the branch it has checked out and how it stands, with its actions on
 * hover. Local and worktrees look alike on purpose: both are places threads work in.
 */
function PlaceHeader({
  kind,
  name,
  title,
  tooltip,
  branch,
  removing,
  renaming,
  onRename,
  onStartRename,
  status,
  base,
  merged,
  problem,
  menu,
  onNewThread,
  onConflicts,
  folded = false,
  onToggleFold,
  threads = [],
  jobs = [],
}: {
  kind: 'local' | 'worktree' | 'cloud';
  name: string;
  /** Shown in place of the name, with a branch icon: Local's branch picker when all its repositories share a branch. */
  title?: ReactNode;
  tooltip: string;
  /** The branch, on a line under the name: Local's picker, or a worktree's label. */
  branch: ReactNode;
  /** It's being removed: shown in place of the branch (folded or not), and its badges and actions step aside. */
  removing?: ReactNode;
  /** The name is being edited in place. */
  renaming?: boolean;
  /** The new name, or null when editing was cancelled. */
  onRename?: (name: string | null) => void;
  onStartRename?: () => void;
  status?: BranchStatus;
  /** What it is measured against for ahead and behind, if anything. */
  base: string | null;
  merged: boolean;
  problem?: string | null;
  menu: ReactNode;
  onNewThread: () => void;
  onConflicts?: () => void;
  /** Only the header shows: its threads are hidden, but for the open one. */
  folded?: boolean;
  onToggleFold?: () => void;
  /** The place's threads, for a folded place's count and dot. */
  threads?: ThreadSummary[];
  /** Git changes waiting to run in the place. */
  jobs?: GitJob[];
}) {
  const [draft, setDraft] = useState(name);
  const need = folded ? sideNeed(threads) : null;
  const Icon = title
    ? GitBranchIcon
    : kind === 'local'
      ? LaptopIcon
      : kind === 'cloud'
        ? CloudIcon
        : GitForkIcon;

  const trouble = problem ?? (status?.missing ? 'Folder missing' : null);
  // The branch gets its own line, so neither it nor the name squeezes the other. Renaming keeps the row one line.
  const twoLines = !!removing || (!!branch && !renaming && !folded);

  return (
    <SidebarRow header className={cn(twoLines && 'h-auto min-h-[42px]')}>
      <div
        className={cn(
          'flex h-full min-w-0 flex-1 gap-1.5 pr-2 pl-[4px] type-small text-body-strong',
          twoLines ? 'items-start py-[3px]' : 'items-center',
        )}
      >
        {onToggleFold ? (
          // The place's icon turns into a chevron on hover: a click folds or unfolds its threads.
          <button
            type="button"
            className="group/fold flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-(--radius-xs) text-muted-ink hover:bg-hairline-soft hover:text-ink"
            title={folded ? `Show ${name}'s threads` : `Fold ${name}'s threads`}
            aria-label={folded ? `Unfold ${name}` : `Fold ${name}`}
            aria-expanded={!folded}
            onClick={onToggleFold}
          >
            <Icon size={12} className="group-hover/row:hidden" />
            <ChevronRightIcon
              size={11}
              className={cn(
                'hidden transition-[rotate] duration-(--duration-fast) group-hover/row:block',
                !folded && 'rotate-90',
              )}
            />
          </button>
        ) : (
          <span
            className="flex size-5 shrink-0 items-center justify-center text-muted-ink"
            title={tooltip}
          >
            <Icon size={12} />
          </span>
        )}
        {renaming ? (
          <input
            className="mr-1 h-6 min-w-0 flex-1 rounded-(--radius-xs) border border-hairline-strong bg-surface px-1 type-small text-ink outline-3 outline-focus-ring outline-solid"
            aria-label="Worktree name"
            value={draft}
            // Renaming starts from an explicit action, so the field should take focus.
            autoFocus
            onFocus={e => {
              setDraft(name);
              e.currentTarget.select();
            }}
            onChange={e => setDraft(e.target.value)}
            onBlur={() => onRename?.(draft.trim() || null)}
            onKeyDown={e => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') onRename?.(null);
            }}
          />
        ) : (
          <div className="flex min-w-0 flex-1 flex-col">
            <div
              className={cn(
                'flex h-5 min-w-0 items-center gap-1.5',
                removing && 'text-muted-ink',
              )}
            >
              {title ? (
                title
              ) : onStartRename ? (
                <button
                  type="button"
                  className="min-w-0 shrink cursor-default truncate text-left font-medium"
                  title={`${tooltip}\nDouble-click to rename.`}
                  onDoubleClick={onStartRename}
                >
                  {name}
                </button>
              ) : (
                <span
                  className="min-w-0 shrink truncate font-medium"
                  title={tooltip}
                >
                  {name}
                </span>
              )}
              {!removing && <QueuedMark jobs={jobs} />}
              <span className="flex-1" />
              {removing ? null : trouble ? (
                <ProblemMark text={trouble} />
              ) : folded ? (
                <>
                  {need && (
                    <span
                      className={cn('size-1.5 shrink-0 rounded-full', need.dot)}
                      title={need.text}
                    />
                  )}
                  {threads.length > 0 && (
                    <span
                      className="shrink-0 type-caption font-normal text-muted-soft tabular-nums"
                      title={`${threads.length} ${threads.length === 1 ? 'thread' : 'threads'}`}
                    >
                      {threads.length}
                    </span>
                  )}
                </>
              ) : (
                status && <Badges status={status} base={base} merged={merged} />
              )}
              {!removing && (
                <ConflictBadge
                  status={status}
                  label={name}
                  onConflicts={onConflicts}
                />
              )}
            </div>
            {removing || (!folded && branch)}
          </div>
        )}
      </div>
      {/* Beside the name only, so a place with a line per repository keeps those lines readable on hover. */}
      {!renaming && !removing && (
        <SidebarRowActions header className="inset-y-auto top-[3px] h-5">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <SidebarAction
                  title={`${name} actions`}
                  aria-label={`Actions for ${name}`}
                />
              }
            >
              <MoreIcon size={14} />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              sideOffset={6}
              className="min-w-56"
            >
              {menu}
            </DropdownMenuContent>
          </DropdownMenu>
          <SidebarAction
            onClick={onNewThread}
            title={`New thread in ${name}`}
            aria-label={`New thread in ${name}`}
          >
            <ComposeIcon size={14} />
          </SidebarAction>
        </SidebarRowActions>
      )}
    </SidebarRow>
  );
}

/**
 * Local's branch, as a command-menu popover: type to filter or name a new branch, arrows to move, Enter to switch
 * (or create), ⌘Enter to open the highlighted branch in a new worktree instead. When switching isn't clean (uncommitted
 * changes, or a worktree has the branch) it asks what should happen, and hands anything past a plain checkout to the
 * agent. Branches are loaded each time it opens.
 */
export function BranchPicker({
  asTitle = false,
  projectId,
  placement,
  repo,
  repoCount = 1,
  current,
  dirty,
  disabled,
  onSwitch,
  onWorktree,
  onGoTo,
  onAgent,
  onNewWorktree,
}: {
  /** Drawn as the place's name rather than a line under it: no icon of its own, in the name's type. */
  asTitle?: boolean;
  projectId: string;
  /** Whose branches: Local's, or Cloud's on the project's machine. */
  placement: Placement;
  /** The one repository it lists and switches, by folder name; all of them when absent. */
  repo?: string;
  /** How many repositories it switches together, shown after the branch when more than one. */
  repoCount?: number;
  /** Local's branch; null while detached. */
  current: string | null;
  /** Local's uncommitted files, which come along when it switches. */
  dirty: number;
  disabled: boolean;
  /** Checks a branch out in Local; with `create`, cuts it as a new branch first. */
  onSwitch: (branch: string, create?: boolean) => void;
  onWorktree: (branch: string) => void;
  /** Goes to the worktree that has a branch checked out, by its name. */
  onGoTo: (worktree: string) => void;
  /** Asks the agent, in a new thread in this checkout, to do a git job. */
  onAgent: (text: string) => void;
  onNewWorktree: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [branches, setBranches] = useState<LocalBranch[] | null>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  /** The branch being switched to while it asks what to do first. */
  const [pending, setPending] = useState<LocalBranch | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const then = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  const q = query.trim();
  const needle = q.toLowerCase();
  // Local's own branch first: it's where you are, and the one row with nothing to do.
  const ordered =
    branches &&
    [
      ...branches.filter(b => b.name === current),
      ...branches.filter(b => b.name !== current),
    ].filter(b => !needle || b.name.toLowerCase().includes(needle));

  const exact = branches?.find(b => b.name === q);
  // A name git would take: no spaces, no leading dash.
  const canCreate = !!q && !exact && /^[^-\s]\S*$/.test(q);
  const place = repo ?? (placement === 'cloud' ? 'Cloud' : 'Local');

  interface Choice {
    label: string;
    hint?: string;
    act: () => void;
  }
  const changes = `${dirty} uncommitted ${dirty === 1 ? 'change' : 'changes'}`;

  /** What switching to `b` can do first, when it isn't a clean checkout. */
  const choicesFor = (b: LocalBranch): Choice[] => {
    const back = {label: 'Back', act: () => setPending(null)};
    const leftover = dirty
      ? ` ${place} also has ${changes}: ask me what to do with them before switching.`
      : '';

    if (b.heldBy) {
      const held = b.heldBy;

      return [
        {
          label: `Move ${b.name} into ${place}`,
          hint: 'agent',
          act: () =>
            onAgent(
              `I want \`${b.name}\` checked out in ${place}, but the ${held} worktree has it. Check that worktree for uncommitted or unpushed work and ask me before dropping any, then free the branch there and check \`${b.name}\` out in ${place}.${leftover}`,
            ),
        },
        {label: `Go to the ${held} worktree`, act: () => onGoTo(held)},
        back,
      ];
    }

    return [
      {
        label: 'Bring them along',
        hint: 'git checkout',
        act: () => onSwitch(b.name),
      },
      {
        label: 'Stash them, then switch',
        hint: 'agent',
        act: () =>
          onAgent(
            `Stash the ${changes} in ${place} with a message saying where they came from, then check out \`${b.name}\`. Tell me the stash's name so I can get them back.`,
          ),
      },
      {
        label: 'Commit them, then switch',
        hint: 'agent',
        act: () =>
          onAgent(
            `Commit the ${changes} in ${place} on \`${current ?? 'HEAD'}\` with a fitting message (show me the message and files first), then check out \`${b.name}\`.`,
          ),
      },
      back,
    ];
  };

  // Every row the arrows walk, top to bottom: Create, the branches, New worktree; or what to do first.
  type Item =
    | {kind: 'create'}
    | {kind: 'branch'; branch: LocalBranch}
    | {kind: 'worktree'}
    | {kind: 'choice'; choice: Choice};
  const choices = pending ? choicesFor(pending) : null;
  const items: Item[] = choices
    ? choices.map(choice => ({kind: 'choice', choice}) as const)
    : [
        ...(canCreate ? [{kind: 'create'} as const] : []),
        ...(ordered ?? []).map(branch => ({kind: 'branch', branch}) as const),
        {kind: 'worktree'},
      ];

  const at = Math.min(active, items.length - 1);

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-item="${at}"]`)
      ?.scrollIntoView({block: 'nearest'});
  }, [at]);

  /** What a row does: Enter or click, or with ⌘ a new worktree for a branch that can have one. */
  const run = (item: Item | undefined, alt = false) => {
    if (!item) return;

    if (item.kind === 'choice') {
      if (item.choice.label === 'Back') return item.choice.act();

      return then(item.choice.act)();
    }

    if (item.kind === 'create') return then(() => onSwitch(q, true))();
    if (item.kind === 'worktree') return then(onNewWorktree)();
    const b = item.branch;
    if (b.name === current) return;
    if (alt && !b.heldBy) return then(() => onWorktree(b.name))();

    if (b.heldBy || dirty > 0) {
      setPending(b);
      setActive(0);

      return;
    }

    then(() => onSwitch(b.name))();
  };

  const row = cn(menuItemClass, 'cursor-pointer');
  const hover = (i: number) => ({
    'data-item': i,
    'data-active': i === at ? '' : undefined,
    onMouseMove: () => i !== at && setActive(i),
  });

  const firstBranch = canCreate ? 1 : 0;

  return (
    <Popover
      open={open}
      onOpenChange={next => {
        setOpen(next);
        if (!next) return;
        setQuery('');
        setActive(0);
        setPending(null);
        setBranches(null);
        void host
          .listLocalBranches(projectId, placement, repo)
          .then(setBranches)
          .catch(() => setBranches([]));
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        title={repo ? `${repo}'s branches` : 'Branches'}
        className={cn(
          asTitle
            ? 'flex h-5 min-w-0 items-center gap-1 font-medium text-body-strong'
            : cn(BRANCH_LINE, 'text-muted-ink'),
          '-ml-1 cursor-pointer rounded-(--radius-xs) px-1 hover:bg-hairline-soft hover:text-ink data-popup-open:bg-hairline-soft data-popup-open:text-ink',
        )}
      >
        {!asTitle && <GitBranchIcon size={10} className="shrink-0" />}
        {repo && <span className="shrink-0 text-muted-soft">{repo}</span>}
        <span className="truncate">{current ?? 'detached HEAD'}</span>
        {repoCount > 1 && (
          <span className="shrink-0 text-muted-soft">· {repoCount} repos</span>
        )}
        <ChevronDownIcon size={10} className="shrink-0" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        className={commandPanelClass}
      >
        <CommandSearch
          autoFocus
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setPending(null);
            setActive(0);
          }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setActive((at + step + items.length) % items.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(items[at], e.metaKey || e.ctrlKey);
            }
          }}
          placeholder="Switch or create branch…"
          aria-label="Switch or create branch"
        />
        <div ref={listRef} className="p-1">
          {/* A fixed height (a label and five rows) whatever the query matches: the popover keeps its size as you
              type, so it doesn't flip or jump; the rest scroll, and New worktree stays in view below. */}
          <div className="h-44 overflow-y-auto">
            {pending && choices && (
              <>
                <CommandLabel>
                  {pending.heldBy
                    ? `${pending.name} is in the ${pending.heldBy} worktree`
                    : `${changes} in ${place}`}
                </CommandLabel>
                {choices.map((c, i) => (
                  <button
                    key={c.label}
                    type="button"
                    {...hover(i)}
                    onClick={() => run(items[i])}
                    className={row}
                  >
                    <span className="min-w-0 flex-1 truncate">{c.label}</span>
                    {c.hint && (
                      <span className="shrink-0 type-caption text-muted-soft">
                        {c.hint}
                      </span>
                    )}
                  </button>
                ))}
              </>
            )}
            {!pending && canCreate && (
              <>
                <CommandLabel>Create</CommandLabel>
                <button
                  type="button"
                  {...hover(0)}
                  onClick={() => run(items[0])}
                  title={`Create ${q} from ${current ?? 'HEAD'} and switch ${place} to it`}
                  className={row}
                >
                  <PlusIcon size={14} className="shrink-0 text-muted-ink" />
                  <span className="min-w-0 flex-1 truncate">
                    Create branch{' '}
                    <span className="font-medium text-primary">{q}</span>
                  </span>
                  <span className="shrink-0 type-caption text-muted-soft">
                    from {current ?? 'HEAD'}
                  </span>
                </button>
              </>
            )}
            {!pending && ordered === null && (
              <CommandNote>
                <SpinnerIcon size={11} />
                Loading branches
              </CommandNote>
            )}
            {!pending && ordered?.length === 0 && !canCreate && (
              <CommandNote>
                {q ? 'No matching branches' : 'No branches'}
              </CommandNote>
            )}
            {!pending && !!ordered?.length && (
              <CommandLabel>Branches</CommandLabel>
            )}
            {!pending &&
              ordered?.map((b, n) => {
                const i = firstBranch + n;
                const isCurrent = b.name === current;

                return (
                  <div
                    key={b.name}
                    role="button"
                    tabIndex={-1}
                    {...hover(i)}
                    onClick={() => run(items[i])}
                    onKeyDown={e =>
                      e.key === 'Enter' && run(items[i], e.metaKey || e.ctrlKey)
                    }
                    title={
                      isCurrent
                        ? `${place} is on ${b.name}`
                        : b.heldBy
                          ? `In the ${b.heldBy} worktree`
                          : `Check out ${b.name} in ${place}`
                    }
                    className={cn('group/branch', row)}
                  >
                    {b.heldBy ? (
                      <GitForkIcon
                        size={14}
                        className="shrink-0 text-muted-ink"
                      />
                    ) : (
                      <GitBranchIcon
                        size={14}
                        className="shrink-0 text-muted-ink"
                      />
                    )}
                    <span
                      className={cn(
                        'min-w-0 flex-1 truncate',
                        isCurrent && 'font-medium text-ink',
                      )}
                    >
                      {b.name}
                    </span>
                    {(b.heldBy || (b.isDefault && !isCurrent)) && (
                      <span className="max-w-28 shrink-0 truncate type-caption text-muted-soft">
                        {b.heldBy ?? 'default'}
                      </span>
                    )}
                    {isCurrent && (
                      <CheckIcon size={14} className="shrink-0 text-primary!" />
                    )}
                  </div>
                );
              })}
          </div>
          {!pending && (
            <>
              <CommandLabel>Worktree</CommandLabel>
              <button
                type="button"
                {...hover(items.length - 1)}
                onClick={() => run(items[items.length - 1])}
                className={row}
              >
                <GitForkIcon size={14} className="shrink-0 text-muted-ink" />
                <span className="flex-1">New worktree…</span>
              </button>
            </>
          )}
        </div>
        <CommandFooter
          keys={
            pending
              ? [
                  ['↵', 'Choose'],
                  ['esc', 'Close'],
                ]
              : [
                  ['↵', 'Switch'],
                  ['⌘↵', 'Worktree'],
                  ['esc', 'Close'],
                ]
          }
        />
      </PopoverContent>
    </Popover>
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

/**
 * Beside a place's name: a clock while git changes wait for its threads (with their count when there are several), or
 * a spinner while one runs. Kept by the name rather than with the badges, so its count can't read as part of theirs.
 */
function QueuedMark({jobs}: {jobs: GitJob[]}) {
  if (jobs.length === 0) return null;
  const running = jobs.some(j => j.running);

  return (
    <SidebarMeta
      title={`${running ? 'Running' : 'Waiting to run'}: ${jobs.map(j => j.label).join(', ')}`}
      className="flex items-center gap-0.5"
    >
      {running ? (
        <SpinnerIcon size={11} className="shrink-0" />
      ) : (
        <ClockIcon size={11} className="shrink-0" />
      )}
      {jobs.length > 1 && jobs.length}
    </SidebarMeta>
  );
}

/** Uncommitted files, or a check once all its work is in its base. */
function Badges({
  status,
  base,
  merged,
}: {
  status: BranchStatus;
  base: string | null;
  merged: boolean;
}) {
  if (status.missing) return null;
  if (merged)
    return (
      <SidebarMeta
        title={`Merged into ${base ?? 'its base branch'}`}
        className="flex items-center"
      >
        <CheckIcon size={11} />
      </SidebarMeta>
    );

  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {status.dirty > 0 && (
        <SidebarMeta
          title={`${status.dirty} ${status.dirty === 1 ? 'file has' : 'files have'} uncommitted changes`}
          className="flex items-center gap-0.5"
        >
          <FileDiffIcon size={11} className="text-attention-ink" />
          {status.dirty}
        </SidebarMeta>
      )}
    </span>
  );
}

function ThreadList({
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
}) {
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

/**
 * A git action's result as a notice, top right. Renders nothing itself: it shows the notice while mounted, a new result
 * replaces the last one (restarting its time), and unmounting takes it away.
 */
function GitNotice({
  notice,
  onDismiss,
  onResolve,
  onResolveManually,
  onFix,
}: {
  notice: Notice;
  /** Called with the notice that went, once it's dismissed or times out. */
  onDismiss: (notice: Notice) => void;
  onResolve?: () => void;
  /** Opens the page to resolve the conflicts by hand. */
  onResolveManually?: () => void;
  /** Agrees to what a blocked merge needs, e.g. committing first, and runs it again. */
  onFix?: () => void;
}) {
  // The handlers are new each render; the notice reads the latest without being shown again.
  const handlers = useRef({onDismiss, onResolve, onResolveManually, onFix});
  handlers.current = {onDismiss, onResolve, onResolveManually, onFix};
  const has = {
    resolve: Boolean(onResolve),
    manual: Boolean(onResolveManually),
    fix: Boolean(onFix),
  };

  useEffect(() => {
    // Taken away here (a new result, or unmounting) isn't the user dismissing it.
    let replaced = false;
    const id = showNotice({
      ...gitNoticeContent(notice, has, handlers),
      onDismiss: () => {
        if (!replaced) handlers.current.onDismiss(notice);
      },
    });

    return () => {
      replaced = true;
      dismissNotice(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- shown again only for a new result
  }, [notice]);

  return null;
}

/** What a git result's notice says and offers. */
function gitNoticeContent(
  notice: Notice,
  has: {resolve: boolean; manual: boolean; fix: boolean},
  handlers: {
    current: {
      onResolve?: () => void;
      onResolveManually?: () => void;
      onFix?: () => void;
    };
  },
): NoticeOptions {
  const {result, error} = notice;
  const blocked = result?.blocked ?? null;
  const conflicts = result?.conflicts ?? [];
  const warnings = result?.warnings ?? [];
  const warn = Boolean(error) || blocked !== null || warnings.length > 0;
  const verb = notice.again?.verb ?? 'merge';
  const fixLabel = blocked
    ? [
        blocked.commit && 'commit',
        blocked.switchTo && `switch Local to ${blocked.switchTo}`,
        verb,
      ]
        .filter(Boolean)
        .join(', ')
        .replace(new RegExp(`, ${verb}$`), ` and ${verb}`)
        .replace(/^./, c => c.toUpperCase())
    : '';

  // Conflicts, a blocked action and warnings need a look, so those stay; anything else lingers a while, and holds still
  // while the pointer is on it.
  const sticky =
    conflicts.length > 0 || blocked !== null || warnings.length > 0;

  // The first sentence is the headline; whatever follows it is detail.
  const text = error ?? result?.message ?? '';
  // A blocked merge reads "Can't merge yet: <reason>."; the part before the colon is the headline.
  const colon = blocked ? text.indexOf(': ') : -1;
  const cut = error ? -1 : colon > 0 ? colon : text.indexOf('. ');
  const headline =
    colon > 0
      ? `${text.slice(0, colon)}.`
      : cut > 0
        ? text.slice(0, cut + 1)
        : text;

  const detail =
    cut > 0 ? text.slice(cut + 2).replace(/^./, c => c.toUpperCase()) : '';

  const actions: NoticeAction[] = [];
  const queued = result?.queued;

  // Queued behind working threads: run it now by stopping them, or take it back.
  if (queued) {
    if (queued.busy > 0)
      actions.push({
        label:
          queued.busy === 1
            ? 'Stop the thread and run now'
            : `Stop ${queued.busy} threads and run now`,
        onClick: () => void host.gitJob(queued.jobId, 'run'),
      });
    actions.push({
      label: 'Remove',
      onClick: () => void host.gitJob(queued.jobId, 'remove'),
    });
  }

  if (blocked && has.fix)
    actions.push({
      label: fixLabel,
      onClick: () => handlers.current.onFix?.(),
    });

  if (conflicts.length > 0 && has.manual)
    actions.push({
      label: 'Resolve manually',
      onClick: () => handlers.current.onResolveManually?.(),
    });

  if (conflicts.length > 0 && has.resolve)
    actions.push({
      label: 'Ask the agent to resolve',
      onClick: () => handlers.current.onResolve?.(),
    });

  return {
    tone: error ? 'error' : warn ? 'warning' : queued ? 'info' : 'done',
    title: headline,
    lines: [
      ...(detail ? [detail] : []),
      ...warnings,
      ...(conflicts.length > 0 ? [`Conflicts: ${conflicts.join(', ')}`] : []),
    ],
    actions,
    sticky,
    duration: error ? 14000 : 9000,
  };
}
