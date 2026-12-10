import type {Checkout, Place} from '@n8n-loop/protocol/host-api/inputs';
import type {
  BranchChoice,
  BranchLog,
  BranchPr,
  ChangeStage,
  LogCommit,
  Project,
  StagedChange,
  UnstagedChange,
  WorktreeStatus,
} from '@n8n-loop/protocol/host-api/types';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FileIcon,
  FileMinusIcon,
  FilePlusIcon,
  FolderIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  ListIcon,
  LoaderIcon,
  MessageSquareIcon,
  MinusIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCwIcon,
  SearchIcon,
  SparklesIcon,
  Undo2Icon,
  XIcon,
} from 'lucide-react';
import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  isBoolean,
  isNullableString,
  useStoredState,
} from '@/app/use-stored-state';
import {SpinnerIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {
  CommandFooter,
  CommandLabel,
  CommandNote,
  CommandSearch,
  commandPanelClass,
} from '@/components/ui/command';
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
import {menuItemClass} from '@/components/ui/menu-styles';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {VirtualRows} from '@/components/virtual-rows';
import {useChecks} from '@/features/checks/use-checks';
import {
  BranchPicker,
  GitNotice,
  mainActions,
  type Notice,
  type PlaceAction,
  PlaceActionsPicker,
  SidebarAction,
  worktreeActions,
} from '@/features/sidebar';
import {host, local as localHost} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {LruMap} from '@/lib/lru-map';
import {telemetry} from '@/lib/telemetry';
import {cn} from '@/lib/utils';

import {DiffMeter, LineStat} from './diff-meter';
import type {FileChange} from './file-changes';
import {buildTree, treeOrder} from './file-tree';
import {GitErrorCard} from './git-error';
import type {ReviewComment} from './review';
import {
  sourceControlAction,
  sourceControlMenuItems,
} from './source-control-action';
import {PrTabStatus, SourceControlPrTab} from './source-control-pr';
import {type FileStatus, type LoadedDiff, lineStats} from './use-file-diffs';
import type {GitActions} from './use-git-state';
import {useIndex} from './use-index';

const preloadDiffViewer = () => {
  void import('./diff-viewer');
};

/** A file's status is its icon, so the row needs no letter column. */
const STATUS: Record<
  FileStatus,
  {icon: typeof FileIcon; label: string; className: string}
> = {
  new: {icon: FilePlusIcon, label: 'Added', className: 'text-diff-insert-ink'},
  modified: {icon: FileIcon, label: 'Modified', className: 'text-muted-soft'},
  deleted: {
    icon: FileMinusIcon,
    label: 'Deleted',
    className: 'text-diff-delete-ink',
  },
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

function splitPath(path: string) {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (i < 0) return {name: path, dir: ''};

  return {name: path.slice(i + 1), dir: path.slice(0, i)};
}

function groupByFolder<T extends {path: string}>(items: T[]) {
  const map = new Map<string, T[]>();

  for (const item of items) {
    const {dir} = splitPath(item.path);
    const key = dir || '.';
    const list = map.get(key) ?? [];
    list.push(item);
    map.set(key, list);
  }

  return Array.from(map.entries());
}

/** Row heights for virtualized file lists: two-line rows in flat mode, single-line rows (and folder headers) in grouped mode. */
const FLAT_ROW_HEIGHT = 44;
const GROUPED_ROW_HEIGHT = 30;

type ListRow<T> = {kind: 'folder'; dir: string} | {kind: 'file'; item: T};

function buildListRows<T extends {path: string}>(
  items: T[],
  grouped: boolean,
): ListRow<T>[] {
  if (!grouped) return items.map(item => ({kind: 'file', item}));

  const rows: ListRow<T>[] = [];

  for (const [dir, groupItems] of groupByFolder(items)) {
    rows.push({kind: 'folder', dir});

    for (const item of groupItems) {
      rows.push({kind: 'file', item});
    }
  }

  return rows;
}

function listRowKey<T extends {path: string}>(row: ListRow<T>): string {
  return row.kind === 'folder' ? `dir:${row.dir}` : row.item.path;
}

/**
 * The right panel's Changes tab (Source Control): branch header with diff bar and primary action,
 * and 3-way Changes / Commits / PR underline tabs.
 */
export const SourceControl = memo(function SourceControl({
  at,
  project,
  place,
  changes,
  diffs,
  statuses,
  comments,
  viewed,
  git,
  running = false,
  cloud,
  active = true,
  worktrees,
  onOpenFile,
  onViewAll,
  onAskAgent,
}: {
  /** What git works on: the thread, or before a new thread starts, its checkout. */
  at: Checkout | null;
  /** The project this checkout belongs to, so the branch menu can offer unified sync and branch actions. */
  project?: Project;
  /** The thread's project and worktree, so the remote can be fetched; the branch row shows no Fetch button without it. */
  place?: Place;
  changes: FileChange[];
  diffs: Map<string, LoadedDiff>;
  statuses: Map<string, FileStatus>;
  /** The review's comments and the files marked viewed, shown on each file's row. */
  comments: ReviewComment[];
  viewed: Set<string>;
  git: GitActions;
  /** Whether the agent is currently running a turn in this thread. */
  running?: boolean;
  /** A cloud thread's files can't be staged or committed from here yet (discard works). */
  cloud: boolean;
  /** When false (the right-panel tab is hidden), pause git/PR polling until visible again. */
  active?: boolean;
  /** The project's worktrees, so the branch picker can go to the one that holds a branch. */
  worktrees: {id: string; name: string}[];
  /** A file was clicked: open that row's change, staged, unstaged or committed on the branch since `base`, in a tab. */
  onOpenFile: (path: string, stage: ChangeStage, base?: string) => void;
  onViewAll: () => void;
  /** Send a prompt to the agent in the current thread (e.g. to fix a failing CI check). */
  onAskAgent?: (text: string) => void;
}) {
  const [tab, setTab] = useState<'changes' | 'commits' | 'pr'>('changes');
  const [grouped, setGrouped] = useStoredState(
    'sourceControlGrouped',
    false,
    isBoolean,
  );

  const [showStaged, setShowStaged] = useState(true);
  const [showWorking, setShowWorking] = useState(true);
  const [showBranch, setShowBranch] = useState(true);
  const [showUnpushed, setShowUnpushed] = useState(true);
  const [showOrigin, setShowOrigin] = useState(false);
  const [message, setMessage] = useState('');
  const generatedMessageRef = useRef(false);
  const [note, setNote] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<Notice | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [writing, setWriting] = useState(false);
  const [filter, setFilter] = useState('');
  const [stagedMenuPath, setStagedMenuPath] = useState<string | null>(null);
  const [workingMenuPath, setWorkingMenuPath] = useState<string | null>(null);
  const [base, setBase] = useStoredState<string | null>(
    `sourceControlBase:${place?.projectId ?? ''}`,
    null,
    isNullableString,
  );

  const checkoutKey = place
    ? `${place.projectId}:${place.worktreeId ?? ''}:${place.placement ?? ''}`
    : at
      ? typeof at === 'string'
        ? at
        : `${at.projectId}:${at.worktreeId ?? ''}`
      : null;

  const log = useBranchLog(at, git, base, changes, checkoutKey, active);
  const {staged, working} = useIndex(
    at,
    changes,
    git,
    cloud,
    checkoutKey,
    active,
  );

  const {status: placeStatus, reload: reloadPlaceStatus} = usePlaceStatus(
    place,
    git,
    active,
  );

  const dirty = placeStatus?.current.dirty ?? 0;
  // Writing a message reads the thread's own changes.
  const threadId = typeof at === 'string' ? at : null;
  const branchPr = useBranchPr(
    threadId,
    log?.branch ?? null,
    git.version,
    checkoutKey,
    active,
  );

  // Reuse the real Checks API for the PR tab and its inline status badge.
  // Poll actively while the PR tab is open; otherwise use cached / initial load when place is available.
  const checks = useChecks(
    place ?? null,
    active && (tab === 'pr' || branchPr !== null),
  );

  const openPrThreads = useMemo(
    () =>
      checks.view?.kind === 'pr'
        ? checks.view.threads.filter(t => !t.resolved).length
        : 0,
    [checks.view],
  );

  const prNumber =
    checks.view?.kind === 'pr'
      ? checks.view.pr.number
      : (branchPr?.number ?? null);

  const writeMessage = async () => {
    if (!threadId) return;
    setWriting(true);
    setNote(null);

    try {
      setMessage(await host.suggestCommitMessage(threadId));
      generatedMessageRef.current = true;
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

  // Before `git.state` resolves on a first visit to a thread, `changes` still includes already-committed and gitignored
  // transcript edits; wait for git before showing them (locally `working` already holds the checkout's uncommitted files).
  const threadChanges = useMemo(
    () => (git.loading ? [] : changes),
    [git.loading, changes],
  );

  const opens = useMemo(
    () => new Set(threadChanges.map(c => c.path)),
    [threadChanges],
  );

  // A file whose changes are all staged leaves Changes; a partly staged one stays in both. After the thread's own
  // files come the checkout's others, as an editor lists them.
  const unstaged = useMemo(() => {
    const whole = new Set(staged.filter(s => !s.partial).map(s => s.path));

    return [
      ...threadChanges.filter(c => !whole.has(c.path)),
      ...working.filter(w => !opens.has(w.path)),
    ];
  }, [threadChanges, staged, working, opens]);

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

  const openUnstaged = useCallback(
    (path: string) => onOpenFile(path, 'unstaged'),
    [onOpenFile],
  );

  const openStaged = useCallback(
    (path: string) => onOpenFile(path, 'staged'),
    [onOpenFile],
  );

  const logBase = log?.base ?? undefined;
  const openBranch = useCallback(
    (path: string) => onOpenFile(path, 'branch', logBase),
    [onOpenFile, logBase],
  );

  const {stage: gitStage, unstage: gitUnstage, discard: gitDiscard} = git;

  const stageOne = useCallback(
    (path: string) => {
      void gitStage([path]);
    },
    [gitStage],
  );

  const unstageOne = useCallback(
    (path: string) => {
      void gitUnstage([path]);
    },
    [gitUnstage],
  );

  const notesByPath = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of comments) counts.set(c.path, (counts.get(c.path) ?? 0) + 1);

    return counts;
  }, [comments]);

  const hasChanges = staged.length > 0 || unstaged.length > 0;
  const changeCount = staged.length + unstaged.length;
  const canDiscard = git.busy === null;
  const canCommit =
    !cloud && git.busy === null && staged.length > 0 && !!message.trim();

  const commit = async () => {
    if (await git.commitStaged(message)) {
      telemetry.track('commit_created', {
        generated_message: generatedMessageRef.current,
        source: 'user',
      });

      generatedMessageRef.current = false;
      setMessage('');
    }
  };

  const hasUpstream = !!log && log.upstream !== null;
  const effectiveHasPr =
    checks.view?.kind === 'pr'
      ? true
      : checks.view?.kind === 'no-pr'
        ? false
        : null;

  const mainAction = log
    ? sourceControlAction({
        hasUnstaged: unstaged.length > 0,
        hasStaged: staged.length > 0,
        canCommit,
        hasUpstream,
        ahead: log.upstream?.ahead ?? 0,
        behind: log.upstream?.behind ?? 0,
        isDefaultBranch: !!log.branch && log.branch === log.defaultBranch,
        hasPr: effectiveHasPr,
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
        return void setTab('pr');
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
          telemetry.track('commit_created', {
            generated_message: generatedMessageRef.current,
            source: 'user',
          });

          generatedMessageRef.current = false;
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

  const createBranch = async (branch: string) => {
    if (!local) return;

    try {
      const result = await host.checkoutLocal(
        local.projectId,
        branch,
        pl,
        undefined,
        true,
      );

      setNote(result.warnings.join(' ') || null);
    } catch (err) {
      throw new Error(ipcErrorMessage(err));
    }

    await git.refresh();
    await checks.reload();
  };

  /** Hands a git job to the agent, in a new thread in Local. */
  const askAgent = async (text: string) => {
    if (!local) return;
    await host.newThread(local.projectId, undefined, pl);
    await host.sendMessage({text, attachments: []});
  };

  /** Runs a branch-level git action (merge/rebase) and refreshes both the panel and place status. */
  const runPlaceAction = async (
    fn: () => Promise<
      import('@n8n-loop/protocol/host-api/types').WorktreeResult
    >,
    options: {
      worktreeId?: string | null;
      inLocal?: boolean;
      again?: Notice['again'];
      placement?: import('@n8n-loop/protocol/host-api/types').Placement;
    },
  ) => {
    setActionBusy(true);

    try {
      const result = await fn();
      setActionNotice({
        result,
        worktreeId: options.worktreeId ?? null,
        inLocal: options.inLocal ?? false,
        again: options.again,
        placement: options.placement ?? pl,
      });
    } catch (err) {
      setActionNotice({error: ipcErrorMessage(err)});
    } finally {
      await Promise.all([git.refresh(), reloadPlaceStatus()]);
      log?.reload();
      setActionBusy(false);
    }
  };

  const panelWorktree =
    project && local?.worktreeId
      ? project.worktrees.find(w => w.id === local.worktreeId)
      : undefined;

  const defaultBranch =
    placeStatus?.defaultBranch ?? log?.defaultBranch ?? null;

  const currentBranch = log?.branch ?? placeStatus?.branch ?? null;
  const isBusy = git.busy !== null || actionBusy || fetching;

  const panelActions: PlaceAction[] = useMemo(() => {
    if (!project || !local || !currentBranch) return [];
    const onPull = () => void git.pull();
    const onPush = () => void git.push();
    const onFetch = () => void fetchRemote();

    if (panelWorktree) {
      const wtBase =
        panelWorktree.repos[0]?.baseBranch ?? log?.base ?? defaultBranch;

      const blocked =
        !!defaultBranch &&
        placeStatus?.branch !== defaultBranch &&
        !panelWorktree.problem &&
        panelWorktree.repos.some(r => r.branch === defaultBranch);

      return worktreeActions({
        project,
        worktree: panelWorktree,
        branch: currentBranch,
        base: wtBase,
        defaultBranch,
        busy: isBusy,
        ws: placeStatus?.worktrees[panelWorktree.id],
        run: (fn, opts) => runPlaceAction(fn, opts),
        blocked,
        placement: pl,
        hasUpstream,
        onPull,
        onPush,
        onFetch,
      });
    }

    const localBase =
      currentBranch && defaultBranch && currentBranch !== defaultBranch
        ? defaultBranch
        : null;

    const mergeBlocked = project.worktrees.some(
      w =>
        (w.placement ?? 'local') === pl &&
        !!defaultBranch &&
        currentBranch !== defaultBranch &&
        !w.problem &&
        w.repos.some(r => r.branch === defaultBranch),
    );

    return mainActions({
      project,
      placement: pl,
      status: placeStatus?.current,
      branch: currentBranch,
      base: localBase,
      busy: isBusy,
      run: (fn, opts) => runPlaceAction(fn, opts),
      mergeBlocked,
      hasUpstream,
      onPull,
      onPush,
      onFetch,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- action closures invoke latest handlers
  }, [
    project,
    local,
    currentBranch,
    panelWorktree,
    defaultBranch,
    placeStatus,
    isBusy,
    hasUpstream,
    pl,
    log?.base,
  ]);

  const discard = useCallback(
    async (paths: string[]) => {
      const what =
        paths.length === 1
          ? paths[0]?.split(/[\\/]/).at(-1)
          : `all ${paths.length} files`;

      if (!confirm(`Discard the changes in ${what}? This can't be undone.`))
        return;
      // The Changes list holds what isn't staged, so what's staged stays.
      const skipped = await gitDiscard(paths, 'unstaged');
      setNote(
        skipped?.length
          ? `${skipped.length === 1 ? 'One file was' : `${skipped.length} files were`} left as they are: other threads changed them too, or they're outside git.`
          : null,
      );
    },
    [gitDiscard],
  );

  const discardOne = useCallback(
    (path: string) => {
      void discard([path]);
    },
    [discard],
  );

  const stagedPathSet = useMemo(
    () => new Set(shownStaged.map(s => s.path)),
    [shownStaged],
  );

  const workingPathSet = useMemo(
    () => new Set(files.map(f => f.path)),
    [files],
  );

  const activeStagedMenuPath =
    stagedMenuPath && stagedPathSet.has(stagedMenuPath) ? stagedMenuPath : null;

  const activeWorkingMenuPath =
    workingMenuPath && workingPathSet.has(workingMenuPath)
      ? workingMenuPath
      : null;

  const stagedRows = useMemo(
    () => buildListRows(shownStaged, grouped),
    [shownStaged, grouped],
  );

  const workingRows = useMemo(
    () => buildListRows(files, grouped),
    [files, grouped],
  );

  const branchRows = useMemo(
    () => buildListRows(branchFiles, grouped),
    [branchFiles, grouped],
  );

  const rowHeight = grouped ? GROUPED_ROW_HEIGHT : FLAT_ROW_HEIGHT;
  const showDir = grouped ? 'none' : 'below';
  const busy = git.busy !== null;

  const renderWorkingListRow = useCallback(
    (row: ListRow<FileChange | UnstagedChange>) => {
      if (row.kind === 'folder') return <FolderRow dir={row.dir} />;
      const change = row.item;
      const {path} = change;
      const ours = 'hunks' in change;
      const status = ours ? statuses.get(path) : change.status;
      const diff = diffs.get(path);
      const stats = ours ? lineStats(change, diff) : change.lines;
      const binary = diff && !('error' in diff) && diff.binary;
      const lines = stats && !binary ? stats : undefined;
      const notes = notesByPath.get(path) ?? 0;
      const seen = viewed.has(path);

      return (
        <FileRow
          path={path}
          status={status}
          additions={lines?.additions}
          deletions={lines?.deletions}
          showDir={showDir}
          indented={grouped}
          seen={seen}
          notes={notes}
          onSelect={openUnstaged}
          onStage={cloud ? undefined : stageOne}
          onDiscard={discardOne}
          stageDisabled={busy}
          discardDisabled={!canDiscard}
        />
      );
    },
    [
      statuses,
      diffs,
      notesByPath,
      viewed,
      showDir,
      grouped,
      openUnstaged,
      cloud,
      stageOne,
      discardOne,
      busy,
      canDiscard,
    ],
  );

  const renderStagedListRow = useCallback(
    (row: ListRow<StagedChange>) => {
      if (row.kind === 'folder') return <FolderRow dir={row.dir} />;
      const {path, status, partial, lines} = row.item;

      return (
        <FileRow
          path={path}
          status={status}
          additions={lines?.additions}
          deletions={lines?.deletions}
          showDir={showDir}
          indented={grouped}
          badge={partial ? 'partly' : undefined}
          badgeTitle="It has changes that aren't staged too"
          onSelect={openStaged}
          onUnstage={unstageOne}
          stageDisabled={busy}
        />
      );
    },
    [showDir, grouped, openStaged, unstageOne, busy],
  );

  const renderBranchListRow = useCallback(
    (row: ListRow<BranchLog['files'][0]>) => {
      if (row.kind === 'folder') return <FolderRow dir={row.dir} />;
      const {path, status, lines} = row.item;

      return (
        <FileRow
          path={path}
          status={status}
          additions={lines?.additions}
          deletions={lines?.deletions}
          showDir={showDir}
          indented={grouped}
          onSelect={openBranch}
        />
      );
    },
    [showDir, grouped, openBranch],
  );

  const tabs = [
    {
      id: 'changes' as const,
      label: 'Changes',
      count:
        changeCount > 0
          ? `${changeCount}`
          : log?.files.length
            ? `${log.files.length}`
            : undefined,
    },
    {
      id: 'commits' as const,
      label: 'Commits',
      count: log
        ? log.ahead > 0
          ? `↑${log.ahead}`
          : log.commits.length > 0
            ? `${log.commits.length}`
            : undefined
        : undefined,
    },
    {
      id: 'pr' as const,
      label: 'PR',
      badge: openPrThreads > 0 ? `${openPrThreads}` : undefined,
    },
  ];

  const mainLabel =
    mainAction?.kind === 'stage-all'
      ? `Stage all (${unstaged.length})`
      : mainAction?.kind === 'push' &&
          log &&
          log.upstream &&
          log.upstream.ahead > 0
        ? `Push ${log.upstream.ahead} ${log.upstream.ahead === 1 ? 'commit' : 'commits'}`
        : mainAction?.kind === 'sync' && log?.upstream
          ? `Sync · ↓${log.upstream.behind} ↑${log.upstream.ahead}`
          : mainAction?.label;

  const aheadBehind =
    log && (log.ahead > 0 || log.behind > 0) ? formatAheadBehind(log) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Top header */}
      <div className="shrink-0 border-b border-hairline-soft px-3.5 pt-3 pb-0">
        {log && (
          <>
            {/* Branch identity */}
            <div className="flex items-center gap-1.5">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                {local && local.worktreeId === null ? (
                  <BranchPicker
                    projectId={local.projectId}
                    placement={pl}
                    current={log.branch}
                    dirty={dirty}
                    disabled={isBusy}
                    triggerTitle={log.branch ?? 'Detached HEAD'}
                    triggerClassName="-ml-1 flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-(--radius-xs) px-1 py-0.5 font-mono text-[13px] font-semibold text-ink hover:bg-floor-hover data-popup-open:bg-floor-hover"
                    trigger={
                      <>
                        <GitBranchIcon
                          size={13}
                          className="shrink-0 text-muted-soft"
                        />
                        <span className="truncate">
                          {log.branch ?? 'Detached HEAD'}
                        </span>
                        <ChevronDownIcon
                          size={12}
                          className="shrink-0 text-muted-soft"
                        />
                      </>
                    }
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
                    actions={panelActions}
                  />
                ) : panelWorktree && panelActions.length > 0 ? (
                  <PlaceActionsPicker
                    name={panelWorktree.name}
                    actions={panelActions}
                    triggerTitle={`Git actions for ${log.branch ?? panelWorktree.name}`}
                    triggerClassName="-ml-1 flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-(--radius-xs) px-1 py-0.5 font-mono text-[13px] font-semibold text-ink hover:bg-floor-hover data-popup-open:bg-floor-hover"
                    trigger={
                      <>
                        <GitBranchIcon
                          size={13}
                          className="shrink-0 text-muted-soft"
                        />
                        <span className="truncate">
                          {log.branch ?? 'Detached HEAD'}
                        </span>
                        <ChevronDownIcon
                          size={12}
                          className="shrink-0 text-muted-soft"
                        />
                      </>
                    }
                  />
                ) : (
                  <span
                    className="flex min-w-0 items-center gap-1.5 px-1 py-0.5 font-mono text-[13px] font-semibold text-ink"
                    title={log.branch ?? 'Detached HEAD'}
                  >
                    <GitBranchIcon
                      size={13}
                      className="shrink-0 text-muted-soft"
                    />
                    <span className="truncate">
                      {log.branch ?? 'Detached HEAD'}
                    </span>
                  </span>
                )}
              </div>

              {place && (
                <div className="flex shrink-0 items-center">
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <SidebarAction
                          aria-label="Fetch from remote"
                          disabled={fetching}
                          onClick={() => void fetchRemote()}
                        />
                      }
                    >
                      <RefreshCwIcon
                        size={13}
                        className={cn(fetching && 'animate-spin')}
                      />
                    </TooltipTrigger>
                    <TooltipContent
                      align="end"
                      className="max-w-56 flex-col items-start gap-1 py-2"
                    >
                      <span>Fetch from remote</span>
                      <span className="text-[11px] leading-3.5 font-normal text-muted-soft">
                        Checks remotes for new commits. Local branches and files
                        stay untouched.
                      </span>
                      <code className="mt-0.5 rounded-[3px] border border-hairline-soft bg-surface-card px-1.5 py-0.5 font-mono text-[10.5px] leading-3.5 font-normal text-muted-ink">
                        git fetch --all
                      </code>
                    </TooltipContent>
                  </Tooltip>
                </div>
              )}
            </div>

            {/* Base branch on its own quiet line */}
            {log.base && log.base !== log.branch && (
              <div className="mt-0.5 flex items-center gap-1 px-1 text-[11px] text-muted-soft">
                <span className="shrink-0">from</span>
                {place ? (
                  <CompareBase
                    projectId={place.projectId}
                    placement={pl}
                    log={log}
                    value={base}
                    onChange={setBase}
                  />
                ) : (
                  <span className="truncate font-mono" title={log.base}>
                    {log.base}
                  </span>
                )}
              </div>
            )}

            {/* Quiet status line: 5-block diff meter (LOC on hover) + ahead/behind */}
            {((log.lines &&
              (log.lines.additions > 0 || log.lines.deletions > 0)) ||
              log.ahead > 0 ||
              log.behind > 0) && (
              <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-muted-soft">
                <div className="flex items-center gap-2">
                  {log.lines && (
                    <DiffMeter
                      additions={log.lines.additions}
                      deletions={log.lines.deletions}
                      detail={
                        log.base
                          ? `Since ${log.base}, uncommitted included`
                          : undefined
                      }
                    />
                  )}
                </div>
                {aheadBehind && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span
                          className="inline-flex items-center gap-2 py-0.5 font-mono tabular-nums"
                          aria-label={aheadBehind.summary}
                        />
                      }
                    >
                      {log.ahead > 0 && (
                        <span className="text-ink">↑{log.ahead}</span>
                      )}
                      {log.behind > 0 && <span>↓{log.behind}</span>}
                    </TooltipTrigger>
                    <TooltipContent
                      align="end"
                      className="max-w-60 flex-col items-start gap-0.5 py-1.5"
                    >
                      <span>{aheadBehind.summary}</span>
                      {aheadBehind.detail && (
                        <span className="text-[11px] leading-3.5 font-normal text-muted-soft">
                          {aheadBehind.detail}
                        </span>
                      )}
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>
            )}
          </>
        )}

        {git.error ? (
          <GitErrorCard
            error={git.error}
            running={running}
            onDismiss={git.clearError}
            onAskAgent={onAskAgent}
            className="mt-2"
          />
        ) : note ? (
          <p
            aria-live="polite"
            className="mt-2 px-1 type-caption text-muted-ink"
          >
            {note}
          </p>
        ) : null}

        {/* Unified commit composer (only when working tree has edits) */}
        {!cloud && hasChanges && (
          <div className="mt-2.5 rounded-(--radius-sm) bg-surface transition-shadow focus-within:ring-1 focus-within:ring-hairline">
            <textarea
              aria-label="Commit message"
              placeholder="Write a commit message…"
              rows={4}
              value={message}
              onChange={e => setMessage(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  if (canCommit) void commit();
                }
              }}
              className="block w-full resize-none bg-transparent px-3 pt-2.5 pb-1.5 text-[12.5px] leading-[1.45] text-ink placeholder:text-muted-soft focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2 px-2 pb-2">
              <Tooltip>
                <TooltipTrigger render={<span className="inline-flex" />}>
                  <button
                    type="button"
                    aria-label="Write commit message"
                    disabled={!threadId || staged.length === 0 || writing}
                    onClick={() => void writeMessage()}
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-(--radius-xs) px-1.5 text-[11px] text-muted-soft transition-colors hover:bg-floor-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40"
                  >
                    {writing ? (
                      <LoaderIcon size={12} className="animate-spin" />
                    ) : (
                      <SparklesIcon size={12} />
                    )}
                    <span>Suggest</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {!threadId
                    ? 'Start a thread to suggest a commit message'
                    : staged.length === 0
                      ? 'Stage files to suggest a commit message'
                      : writing
                        ? 'Writing commit message…'
                        : 'Suggest commit message'}
                </TooltipContent>
              </Tooltip>

              {mainAction && (
                <div className="flex items-center">
                  <button
                    type="button"
                    disabled={mainAction.disabled || git.busy !== null}
                    title={
                      mainAction.kind === 'commit' && staged.length === 0
                        ? 'Stage files to commit them'
                        : mainAction.label
                    }
                    onClick={() => void runMainAction()}
                    className={cn(
                      'inline-flex h-6 cursor-pointer items-center px-2.5 text-[11.5px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-40',
                      menuItems.length > 0
                        ? 'rounded-l-(--radius-xs)'
                        : 'rounded-(--radius-xs)',
                      canCommit
                        ? 'bg-ink text-surface hover:bg-ink/85'
                        : 'bg-floor-hover text-ink hover:bg-selected/25',
                    )}
                  >
                    {mainLabel}
                  </button>
                  {menuItems.length > 0 && (
                    <DropdownMenu>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <DropdownMenuTrigger
                              render={
                                <button
                                  type="button"
                                  aria-label="More actions"
                                  disabled={git.busy !== null}
                                  className={cn(
                                    'inline-flex h-6 w-5.5 cursor-pointer items-center justify-center rounded-r-(--radius-xs) border-l transition-colors disabled:pointer-events-none disabled:opacity-40',
                                    canCommit
                                      ? 'border-surface/20 bg-ink text-surface hover:bg-ink/85'
                                      : 'border-hairline-soft bg-floor-hover text-muted-ink hover:bg-selected/25 hover:text-ink',
                                  )}
                                />
                              }
                            />
                          }
                        >
                          <ChevronDownIcon size={12} />
                        </TooltipTrigger>
                        <TooltipContent>More actions</TooltipContent>
                      </Tooltip>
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
          </div>
        )}

        {/* Standalone primary action when working tree is clean (e.g. Push, Pull, Sync, Create PR) */}
        {!cloud && !hasChanges && mainAction && (
          <div className="mt-2.5 flex">
            <Button
              size="sm"
              className={cn(
                'h-8 flex-1 text-[12px] font-medium',
                menuItems.length > 0 && 'rounded-r-none',
              )}
              disabled={mainAction.disabled || git.busy !== null}
              title={mainAction.label}
              onClick={() => void runMainAction()}
            >
              {mainLabel}
            </Button>
            {menuItems.length > 0 && (
              <DropdownMenu>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <DropdownMenuTrigger
                        render={
                          <Button
                            size="sm"
                            aria-label="More actions"
                            disabled={git.busy !== null}
                            className="h-8 w-7 rounded-l-none border-l border-canvas/20 px-0"
                          />
                        }
                      />
                    }
                  >
                    <ChevronDownIcon size={13} />
                  </TooltipTrigger>
                  <TooltipContent>More actions</TooltipContent>
                </Tooltip>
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

        {/* 3-way underline tabs */}
        <div className="mt-2 flex items-center gap-5" role="tablist">
          {tabs.map(t => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                'relative flex cursor-pointer items-center gap-1.5 py-2 text-[12px] font-medium transition-colors',
                tab === t.id ? 'text-ink' : 'text-muted-soft hover:text-ink',
              )}
            >
              <span>{t.label}</span>
              {t.id === 'pr' && prNumber !== null && (
                <PrTabStatus number={prNumber} view={checks.view} />
              )}
              {t.count && (
                <span className="font-mono text-[11px] tabular-nums opacity-70">
                  {t.count}
                </span>
              )}
              {t.badge && (
                <span className="rounded-full bg-surface px-1.5 py-[1px] font-mono text-[10px] text-ink tabular-nums">
                  {t.badge}
                </span>
              )}
              {tab === t.id && (
                <span className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-ink" />
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Single scrollable tab body */}
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        {tab === 'changes' && (
          <>
            <InlineFilterBar
              value={filter}
              onChange={setFilter}
              placeholder="Filter files…"
              right={
                <button
                  type="button"
                  onClick={() => setGrouped(g => !g)}
                  title={grouped ? 'Show flat list' : 'Group by folder'}
                  className={cn(
                    'flex h-7 cursor-pointer items-center gap-1 rounded-(--radius-sm) px-2 text-[11px] transition-colors',
                    grouped
                      ? 'bg-selected/15 text-ink'
                      : 'bg-surface text-muted-soft hover:bg-floor-hover hover:text-ink',
                  )}
                >
                  {grouped ? <FolderIcon size={12} /> : <ListIcon size={12} />}
                  <span>{grouped ? 'Tree' : 'Flat'}</span>
                </button>
              }
            />
            <div className="divide-y divide-hairline-soft">
              {shownStaged.length > 0 && (
                <section className="px-2.5 py-2.5">
                  <SectionHeading
                    title="Staged"
                    count={shownStaged.length}
                    collapsible
                    open={showStaged || !!query}
                    onToggle={() => setShowStaged(o => !o)}
                    right={
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <SidebarAction
                              aria-label="Unstage all"
                              disabled={git.busy !== null}
                              onClick={() =>
                                void git.unstage(staged.map(s => s.path))
                              }
                            />
                          }
                        >
                          <MinusIcon size={13} />
                        </TooltipTrigger>
                        <TooltipContent>Unstage all</TooltipContent>
                      </Tooltip>
                    }
                  />
                  {(showStaged || !!query) && (
                    <ContextMenu
                      open={activeStagedMenuPath !== null}
                      onOpenChange={(open, details) => {
                        if (!open) {
                          setStagedMenuPath(null);

                          return;
                        }

                        const target = details.event?.target;
                        const path =
                          target instanceof Element
                            ? (target.closest<HTMLElement>('[data-file-path]')
                                ?.dataset.filePath ?? null)
                            : null;

                        if (path && stagedPathSet.has(path)) {
                          setStagedMenuPath(path);
                        }
                      }}
                    >
                      <ContextMenuTrigger
                        render={
                          <div
                            onContextMenuCapture={e => {
                              const path =
                                e.target instanceof Element
                                  ? (e.target.closest<HTMLElement>(
                                      '[data-file-path]',
                                    )?.dataset.filePath ?? null)
                                  : null;

                              if (!path || !stagedPathSet.has(path)) {
                                e.stopPropagation();
                              }
                            }}
                          >
                            <VirtualRows
                              rows={stagedRows}
                              rowHeight={rowHeight}
                              rowKey={listRowKey}
                              renderRow={renderStagedListRow}
                            />
                          </div>
                        }
                      />
                      <ContextMenuContent>
                        {activeStagedMenuPath && (
                          <FileRowMenu
                            path={activeStagedMenuPath}
                            staged
                            cloud={cloud}
                            busy={busy}
                            canDiscard={false}
                            onOpen={() => openStaged(activeStagedMenuPath)}
                            onStage={() => unstageOne(activeStagedMenuPath)}
                          />
                        )}
                      </ContextMenuContent>
                    </ContextMenu>
                  )}
                </section>
              )}

              {files.length > 0 && (
                <section className="px-2.5 py-2.5">
                  <SectionHeading
                    title="Working tree"
                    count={shownUnstaged.length}
                    collapsible
                    open={showWorking || !!query}
                    onToggle={() => setShowWorking(o => !o)}
                    right={
                      <div className="flex items-center gap-0.5">
                        {!cloud && unstaged.length > 0 && (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <SidebarAction
                                  aria-label="Stage all changes"
                                  disabled={git.busy !== null}
                                  onClick={() =>
                                    void git.stage(unstaged.map(c => c.path))
                                  }
                                />
                              }
                            >
                              <PlusIcon size={13} />
                            </TooltipTrigger>
                            <TooltipContent>Stage all changes</TooltipContent>
                          </Tooltip>
                        )}
                        {canDiscard && unstaged.length > 0 && (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <SidebarAction
                                  aria-label="Discard all changes"
                                  onClick={() =>
                                    void discard(unstaged.map(c => c.path))
                                  }
                                />
                              }
                            >
                              <Undo2Icon size={13} />
                            </TooltipTrigger>
                            <TooltipContent>Discard all changes</TooltipContent>
                          </Tooltip>
                        )}
                        {threadId && (
                          <button
                            type="button"
                            onClick={onViewAll}
                            className="cursor-pointer rounded-(--radius-xs) px-1.5 py-0.5 type-caption text-muted-ink hover:bg-floor-hover hover:text-ink"
                          >
                            View all
                          </button>
                        )}
                      </div>
                    }
                  />
                  {(showWorking || !!query) && (
                    <ContextMenu
                      open={activeWorkingMenuPath !== null}
                      onOpenChange={(open, details) => {
                        if (!open) {
                          setWorkingMenuPath(null);

                          return;
                        }

                        const target = details.event?.target;
                        const path =
                          target instanceof Element
                            ? (target.closest<HTMLElement>('[data-file-path]')
                                ?.dataset.filePath ?? null)
                            : null;

                        if (path && workingPathSet.has(path)) {
                          setWorkingMenuPath(path);
                        }
                      }}
                    >
                      <ContextMenuTrigger
                        render={
                          <div
                            onContextMenuCapture={e => {
                              const path =
                                e.target instanceof Element
                                  ? (e.target.closest<HTMLElement>(
                                      '[data-file-path]',
                                    )?.dataset.filePath ?? null)
                                  : null;

                              if (!path || !workingPathSet.has(path)) {
                                e.stopPropagation();
                              }
                            }}
                          >
                            <VirtualRows
                              rows={workingRows}
                              rowHeight={rowHeight}
                              rowKey={listRowKey}
                              renderRow={renderWorkingListRow}
                            />
                          </div>
                        }
                      />
                      <ContextMenuContent>
                        {activeWorkingMenuPath && (
                          <FileRowMenu
                            path={activeWorkingMenuPath}
                            staged={false}
                            cloud={cloud}
                            busy={busy}
                            canDiscard={canDiscard}
                            onOpen={() => openUnstaged(activeWorkingMenuPath)}
                            onStage={() => stageOne(activeWorkingMenuPath)}
                            onDiscard={() => discardOne(activeWorkingMenuPath)}
                          />
                        )}
                      </ContextMenuContent>
                    </ContextMenu>
                  )}
                </section>
              )}

              {branchFiles.length > 0 && (
                <section className="px-2.5 py-2.5">
                  <SectionHeading
                    title="Changed on branch"
                    count={branchFiles.length}
                    collapsible
                    open={showBranch || !!query}
                    onToggle={() => setShowBranch(o => !o)}
                    countTitle={
                      query
                        ? undefined
                        : `${branchFiles.length} ${branchFiles.length === 1 ? 'file' : 'files'} changed vs ${log?.base}`
                    }
                    right={
                      !files.length && threadId && staged.length > 0 ? (
                        <button
                          type="button"
                          onClick={onViewAll}
                          className="cursor-pointer rounded-(--radius-xs) px-1.5 py-0.5 type-caption text-muted-ink hover:bg-floor-hover hover:text-ink"
                        >
                          View all
                        </button>
                      ) : undefined
                    }
                  />
                  {(showBranch || !!query) && (
                    <VirtualRows
                      rows={branchRows}
                      rowHeight={rowHeight}
                      rowKey={listRowKey}
                      renderRow={renderBranchListRow}
                    />
                  )}
                </section>
              )}

              {shownStaged.length === 0 &&
                files.length === 0 &&
                branchFiles.length === 0 && (
                  <p className="px-4 py-6 text-center text-[12px] text-muted-soft">
                    {query
                      ? `No files matching "${filter.trim()}".`
                      : 'No changes yet.'}
                  </p>
                )}
            </div>
          </>
        )}

        {tab === 'commits' && (
          <>
            <InlineFilterBar
              value={filter}
              onChange={setFilter}
              placeholder="Search commits or hash…"
            />
            {log ? (
              <CommitTimeline
                log={log}
                query={query}
                showUnpushed={showUnpushed}
                onToggleUnpushed={() => setShowUnpushed(o => !o)}
                showOrigin={showOrigin}
                onToggleOrigin={() => setShowOrigin(o => !o)}
                onRefresh={log.reload}
              />
            ) : (
              <p className="px-4 py-6 text-center text-[12px] text-muted-soft">
                No commits yet.
              </p>
            )}
          </>
        )}

        {tab === 'pr' && (
          <SourceControlPrTab
            place={place}
            threadId={threadId}
            checks={checks}
            branchPr={branchPr}
            branch={log?.branch ?? log?.defaultBranch ?? null}
            defaultBase={
              base ??
              log?.base?.replace(/^origin\//, '') ??
              log?.defaultBranch ??
              ''
            }
            basePicker={
              place && log ? (
                <CompareBase
                  variant="field"
                  projectId={place.projectId}
                  placement={pl}
                  log={log}
                  value={base}
                  onChange={setBase}
                />
              ) : undefined
            }
            uncommittedCount={changeCount}
            aheadCount={log?.upstream?.ahead ?? log?.ahead ?? 0}
            onCreateBranch={
              local && local.worktreeId === null ? createBranch : undefined
            }
            onAskAgent={onAskAgent}
          />
        )}
      </div>

      {actionNotice && (
        <GitNotice
          notice={actionNotice}
          onDismiss={gone => setActionNotice(n => (n === gone ? null : n))}
          onFix={
            actionNotice.result?.blocked && actionNotice.again
              ? () => {
                  const blocked = actionNotice.result?.blocked;
                  const again = actionNotice.again;
                  if (!blocked || !again) return;
                  void runPlaceAction(() => again.run(blocked), {
                    worktreeId: actionNotice.worktreeId,
                    inLocal: actionNotice.inLocal,
                    again,
                    placement: actionNotice.placement,
                  });
                }
              : undefined
          }
        />
      )}
    </div>
  );
});

/** Headline and remote-sync detail for the ahead/behind counter tooltip. */
function formatAheadBehind(log: BranchLog): {
  summary: string;
  detail: string | null;
} {
  let summary: string;

  if (log.ahead > 0 && log.behind > 0) {
    summary = `${log.ahead} ahead, ${log.behind} behind${log.base ? ` ${log.base}` : ''}`;
  } else if (log.ahead > 0) {
    const noun = log.ahead === 1 ? 'commit' : 'commits';
    summary = `${log.ahead} ${noun} ahead${log.base ? ` of ${log.base}` : ''}`;
  } else {
    const noun = log.behind === 1 ? 'commit' : 'commits';
    summary = `${log.behind} ${noun} behind${log.base ? ` ${log.base}` : ''}`;
  }

  let detail: string | null = null;

  if (log.upstream === null) {
    detail = 'Not published to a remote yet';
  } else if (log.upstream.ahead === 0 && log.upstream.behind === 0) {
    detail = 'Up to date with remote';
  } else if (
    log.upstream.ahead === log.ahead &&
    log.upstream.behind === log.behind
  ) {
    if (log.upstream.ahead > 0 && log.upstream.behind > 0) {
      detail = 'Diverged from remote — sync to reconcile';
    } else if (log.upstream.ahead > 0) {
      detail = 'Not yet pushed to remote';
    } else {
      detail = 'Remote has newer commits to pull';
    }
  } else {
    const parts: string[] = [];

    if (log.upstream.ahead > 0) parts.push(`${log.upstream.ahead} to push`);
    if (log.upstream.behind > 0) parts.push(`${log.upstream.behind} to pull`);
    detail = `Remote: ${parts.join(', ')}`;
  }

  return {summary, detail};
}

function InlineFilterBar({
  value,
  onChange,
  placeholder,
  right,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  right?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-1.5 px-3 py-2">
      <div className="relative flex-1">
        <SearchIcon
          size={12}
          className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-soft"
        />
        <input
          type="text"
          aria-label={placeholder}
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder={placeholder}
          className="h-7 w-full rounded-(--radius-sm) bg-surface pr-7 pl-7 text-[12px] text-ink placeholder:text-muted-soft focus:ring-1 focus:ring-hairline focus:outline-none"
        />
        {value && (
          <button
            type="button"
            aria-label="Clear filter"
            onClick={() => onChange('')}
            className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-muted-soft hover:text-ink"
          >
            <XIcon size={12} />
          </button>
        )}
      </div>
      {right}
    </div>
  );
}

function SectionHeading({
  title,
  count,
  countTitle,
  right,
  collapsible,
  open,
  onToggle,
}: {
  title: string;
  count?: number | string;
  countTitle?: string;
  right?: ReactNode;
  collapsible?: boolean;
  open?: boolean;
  onToggle?: () => void;
}) {
  const inner = (
    <span className="flex items-center gap-1.5 text-[11px] font-medium tracking-[0.02em] text-muted-soft">
      {collapsible && (
        <ChevronRightIcon
          size={12}
          className={cn('transition-transform', open && 'rotate-90')}
        />
      )}
      <span>{title}</span>
      {count !== undefined && (
        <span
          title={countTitle}
          className="rounded-full bg-surface px-1.5 py-[1px] font-mono text-[10px] text-muted-soft tabular-nums"
        >
          {count}
        </span>
      )}
    </span>
  );

  return (
    <div
      className={cn(
        'flex items-center justify-between px-1.5',
        (!collapsible || open) && 'mb-1.5',
      )}
    >
      {collapsible ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex cursor-pointer items-center hover:text-ink"
        >
          {inner}
        </button>
      ) : (
        inner
      )}
      {right}
    </div>
  );
}

const FolderRow = memo(function FolderRow({dir}: {dir: string}) {
  return (
    <div
      onContextMenu={e => e.stopPropagation()}
      className="flex h-full items-center gap-1.5 px-2 pt-1 text-[11px] text-muted-soft"
    >
      <FolderIcon size={11} className="shrink-0 opacity-70" />
      <span className="truncate font-mono">{dir}</span>
    </div>
  );
});

const FileRow = memo(function FileRow({
  path,
  status,
  additions,
  deletions,
  showDir = 'below',
  indented = false,
  seen,
  notes = 0,
  badge,
  badgeTitle,
  onSelect,
  onStage,
  onUnstage,
  onDiscard,
  stageDisabled = false,
  discardDisabled = false,
}: {
  path: string;
  status: FileStatus | undefined;
  additions?: number;
  deletions?: number;
  showDir?: 'below' | 'none';
  indented?: boolean;
  seen?: boolean;
  notes?: number;
  badge?: string;
  badgeTitle?: string;
  onSelect: (path: string) => void;
  onStage?: (path: string) => void;
  onUnstage?: (path: string) => void;
  onDiscard?: (path: string) => void;
  stageDisabled?: boolean;
  discardDisabled?: boolean;
}) {
  const {name, dir} = splitPath(path);
  const hasActions = Boolean(onStage || onUnstage || onDiscard);

  return (
    <div
      title={path}
      data-file-path={path}
      className={cn(
        'group/file flex h-full items-center gap-2 rounded-(--radius-sm) transition-colors hover:bg-floor-hover',
        indented ? 'pr-2 pl-4' : 'px-2',
      )}
    >
      <button
        type="button"
        onPointerEnter={preloadDiffViewer}
        onClick={() => onSelect(path)}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
      >
        <StatusIcon status={status} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                'truncate text-[13px] leading-tight font-medium',
                seen ? 'text-muted-ink' : 'text-ink',
              )}
            >
              {name}
            </span>
            {seen && (
              <CheckIcon
                size={13}
                aria-label="Viewed"
                className="shrink-0 text-success-ink"
              />
            )}
            {badge && (
              <span
                title={badgeTitle}
                className="shrink-0 type-caption text-muted-ink"
              >
                {badge}
              </span>
            )}
          </div>
          {showDir === 'below' && dir && (
            <div className="truncate text-[11px] leading-tight text-muted-soft">
              {dir}
            </div>
          )}
        </div>
      </button>
      {notes > 0 && (
        <span
          title={`${notes} review comment${notes === 1 ? '' : 's'}`}
          className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-ink"
        >
          <MessageSquareIcon size={11} />
          {notes}
        </span>
      )}
      {hasActions && (
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/file:opacity-100 focus-within:opacity-100">
          {onStage && (
            <SidebarAction
              title="Stage"
              aria-label={`Stage ${path}`}
              disabled={stageDisabled}
              onClick={e => {
                e.stopPropagation();
                onStage(path);
              }}
            >
              <PlusIcon size={13} />
            </SidebarAction>
          )}
          {onUnstage && (
            <SidebarAction
              title="Unstage"
              aria-label={`Unstage ${path}`}
              disabled={stageDisabled}
              onClick={e => {
                e.stopPropagation();
                onUnstage(path);
              }}
            >
              <MinusIcon size={13} />
            </SidebarAction>
          )}
          {onDiscard && (
            <SidebarAction
              title="Discard changes"
              aria-label={`Discard changes in ${path}`}
              disabled={discardDisabled}
              onClick={e => {
                e.stopPropagation();
                onDiscard(path);
              }}
            >
              <Undo2Icon size={13} />
            </SidebarAction>
          )}
        </div>
      )}
      {additions !== undefined && deletions !== undefined && (
        <DiffMeter additions={additions} deletions={deletions} nativeTooltip />
      )}
    </div>
  );
});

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

/** A collapsible heading with a count, and its actions on the right. Shared with PortsPanel. */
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

function StatusIcon({status}: {status: FileStatus | undefined}) {
  const {icon: Icon, label, className} = STATUS[status ?? 'modified'];

  return (
    <Icon
      size={14}
      strokeWidth={1.6}
      aria-label={status ? label : undefined}
      className={cn('shrink-0', className)}
    />
  );
}

/** A short age for a commit: 4m, 3h, 2d. */
function age(time: number): string {
  const minutes = Math.max(1, Math.round((Date.now() / 1000 - time) / 60));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;

  return `${Math.round(hours / 24)}d`;
}

/**
 * The branch's commits in a vertical timeline: unpushed commits above with HEAD badge,
 * older commits already on the base collapsed below by default.
 */
function CommitTimeline({
  log,
  query,
  showUnpushed,
  onToggleUnpushed,
  showOrigin,
  onToggleOrigin,
  onRefresh,
}: {
  log: BranchLog;
  query: string;
  showUnpushed: boolean;
  onToggleUnpushed: () => void;
  showOrigin: boolean;
  onToggleOrigin: () => void;
  onRefresh: () => void;
}) {
  const shownCommits = useMemo(
    () =>
      query
        ? log.commits.filter(
            c =>
              c.subject.toLowerCase().includes(query) ||
              c.hash.toLowerCase().includes(query) ||
              c.author.toLowerCase().includes(query),
          )
        : log.commits,
    [log.commits, query],
  );

  if (shownCommits.length === 0) {
    return (
      <p className="px-4 py-6 text-center text-[12px] text-muted-soft">
        {query ? `No commits matching "${query}".` : 'No commits yet.'}
      </p>
    );
  }

  const {base} = log;
  const tracked = base !== null && base !== log.branch;
  let split = 0;

  if (tracked) {
    const atBase = shownCommits.findIndex(c => c.refs.includes(base));
    split =
      atBase >= 0
        ? atBase
        : query
          ? shownCommits.length
          : Math.min(log.ahead, shownCommits.length);
  }

  const unpushed = shownCommits.slice(0, split);
  const onBase = shownCommits.slice(split);

  return (
    <div className="divide-y divide-hairline-soft">
      {unpushed.length > 0 && (
        <section className="px-3 py-3">
          <SectionHeading
            title="Not pushed"
            count={unpushed.length}
            collapsible
            open={showUnpushed || !!query}
            onToggle={onToggleUnpushed}
            right={
              <Tooltip>
                <TooltipTrigger
                  render={
                    <SidebarAction
                      aria-label="Refresh commits"
                      onClick={onRefresh}
                    />
                  }
                >
                  <RotateCwIcon size={12} />
                </TooltipTrigger>
                <TooltipContent>Refresh commits</TooltipContent>
              </Tooltip>
            }
          />
          {(showUnpushed || !!query) && (
            <ol className="relative ml-2.5 border-l border-hairline pl-3.5">
              {unpushed.map((c, idx) => (
                <TimelineCommitRow key={c.hash} commit={c} isHead={idx === 0} />
              ))}
            </ol>
          )}
        </section>
      )}

      {onBase.length > 0 && (
        <section className="px-3 py-3">
          <SectionHeading
            title={tracked ? `Already on ${base}` : 'Commits'}
            count={onBase.length}
            collapsible
            open={tracked ? showOrigin || !!query : showUnpushed || !!query}
            onToggle={tracked ? onToggleOrigin : onToggleUnpushed}
            right={
              unpushed.length === 0 ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <SidebarAction
                        aria-label="Refresh commits"
                        onClick={onRefresh}
                      />
                    }
                  >
                    <RotateCwIcon size={12} />
                  </TooltipTrigger>
                  <TooltipContent>Refresh commits</TooltipContent>
                </Tooltip>
              ) : undefined
            }
          />
          {(tracked ? showOrigin || !!query : showUnpushed || !!query) && (
            <ol className="mt-1.5 space-y-0.5">
              {onBase.map(c => (
                <li
                  key={c.hash}
                  title={`${c.subject}\n${c.author}, ${new Date(c.time * 1000).toLocaleString()}\n${c.hash.slice(0, 7)}`}
                  className="flex items-center gap-2 rounded-(--radius-sm) px-2 py-1.5 text-[12px] hover:bg-floor-hover"
                >
                  <GitCommitHorizontalIcon
                    size={13}
                    className="shrink-0 text-muted-soft opacity-60"
                  />
                  <span className="min-w-0 flex-1 truncate text-muted-soft">
                    {c.subject}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-muted-soft tabular-nums">
                    {age(c.time)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </div>
  );
}

function TimelineCommitRow({
  commit: c,
  isHead,
}: {
  commit: LogCommit;
  isHead: boolean;
}) {
  return (
    <li
      title={`${c.subject}\n${c.author}, ${new Date(c.time * 1000).toLocaleString()}\n${c.hash.slice(0, 7)}`}
      className="relative pb-3 last:pb-0"
    >
      <span
        className={cn(
          'absolute top-1.5 -left-[18.5px] size-2 rounded-full ring-2 ring-canvas',
          isHead ? 'bg-ink' : 'bg-muted-soft',
        )}
      />
      <div className="-mx-2 rounded-(--radius-sm) px-2 py-1 transition-colors hover:bg-floor-hover">
        <p className="text-[13px] leading-snug font-medium text-ink">
          {c.subject}
        </p>
        <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-muted-soft tabular-nums">
          <span>{c.hash.slice(0, 7)}</span>
          <span>·</span>
          <span className="truncate font-sans">{c.author}</span>
          <span>·</span>
          <span>{age(c.time)}</span>
          {isHead && (
            <span className="ml-auto rounded-full bg-surface px-1.5 py-[1px] font-sans text-[10px] text-ink">
              HEAD
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

export {LineStat};

/** The base the branch is compared against: a command-menu popover over the project's remote branches, remembered per project. */
function CompareBase({
  variant = 'inline',
  projectId,
  placement,
  log,
  value,
  onChange,
}: {
  variant?: 'inline' | 'field';
  projectId: string;
  placement: 'local' | 'cloud';
  log: BranchLog;
  value: string | null;
  onChange: (base: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [branches, setBranches] = useState<BranchChoice[] | null>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const defaultName = log.defaultBranch ?? 'Default branch';
  const q = query.trim();
  const needle = q.toLowerCase();

  interface BaseItem {
    key: string;
    label: string;
    value: string | null;
    isDefault?: boolean;
  }

  const items: BaseItem[] = useMemo(() => {
    const list: BaseItem[] = [];
    const defaultItem: BaseItem = {
      key: '__default__',
      label: defaultName,
      value: null,
      isDefault: true,
    };

    if (
      !needle ||
      defaultName.toLowerCase().includes(needle) ||
      'default'.includes(needle)
    ) {
      list.push(defaultItem);
    }

    if (branches) {
      for (const b of branches) {
        if (b.name === log.defaultBranch) continue;

        if (!needle || b.name.toLowerCase().includes(needle)) {
          list.push({key: b.name, label: b.name, value: b.name});
        }
      }
    }

    return list;
  }, [branches, defaultName, log.defaultBranch, needle]);

  const at = items.length > 0 ? Math.min(active, items.length - 1) : 0;

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-item="${at}"]`)
      ?.scrollIntoView({block: 'nearest'});
  }, [at]);

  const pick = (item: BaseItem | undefined) => {
    if (!item) return;
    setOpen(false);
    onChange(item.value);
  };

  const row = cn(menuItemClass, 'cursor-pointer');

  return (
    <Popover
      open={open}
      onOpenChange={next => {
        setOpen(next);
        if (!next) return;
        setQuery('');
        setActive(0);
        setBranches(null);
        void host
          .listBranches(projectId, '', placement)
          .then(list => setBranches(list.filter(b => b.kind === 'remote')))
          .catch(() => setBranches([]));
      }}
    >
      {variant === 'field' ? (
        <PopoverTrigger
          title={`Base branch (${value ?? log.base?.replace(/^origin\//, '') ?? defaultName})`}
          aria-label="Base branch"
          className="flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-(--radius-sm) bg-surface px-3 text-[12px] text-ink transition-colors hover:bg-floor-hover data-popup-open:bg-floor-hover"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="shrink-0 text-muted-soft">Base</span>
            <GitBranchIcon size={12} className="shrink-0 text-muted-soft" />
            <span className="truncate font-mono text-ink">
              {value ?? log.base?.replace(/^origin\//, '') ?? defaultName}
            </span>
          </span>
          <ChevronDownIcon size={12} className="shrink-0 text-muted-soft" />
        </PopoverTrigger>
      ) : (
        <PopoverTrigger
          title={`Change the branch to compare with (${log.base})`}
          className="inline-flex min-w-0 cursor-pointer items-center gap-0.5 rounded-(--radius-xs) px-1 py-0.5 -ml-1 font-mono text-[11px] text-muted-soft hover:bg-hairline-soft hover:text-ink data-popup-open:bg-hairline-soft data-popup-open:text-ink"
        >
          <span className="truncate">{log.base}</span>
          <ChevronDownIcon size={10} className="shrink-0 opacity-70" />
        </PopoverTrigger>
      )}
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
            setActive(0);
          }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              if (items.length === 0) return;
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setActive((at + step + items.length) % items.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              pick(items[at]);
            }
          }}
          placeholder={
            variant === 'field'
              ? 'Choose base branch…'
              : 'Compare with base branch…'
          }
          aria-label={
            variant === 'field'
              ? 'Choose base branch'
              : 'Compare with base branch'
          }
        />
        <div ref={listRef} className="p-1">
          <div className="h-44 overflow-y-auto">
            {branches === null && (
              <CommandNote>
                <SpinnerIcon size={11} />
                Loading branches
              </CommandNote>
            )}
            {branches !== null && items.length === 0 && (
              <CommandNote>No matching branches</CommandNote>
            )}
            {branches !== null && items.length > 0 && (
              <CommandLabel>Base branches</CommandLabel>
            )}
            {branches !== null &&
              items.map((item, i) => {
                const isSelected = item.value === value;

                return (
                  <button
                    key={item.key}
                    type="button"
                    data-item={i}
                    data-active={i === at ? '' : undefined}
                    onMouseMove={() => i !== at && setActive(i)}
                    onClick={() => pick(item)}
                    className={row}
                  >
                    <GitBranchIcon
                      size={14}
                      className="shrink-0 text-muted-ink"
                    />
                    <span
                      className={cn(
                        'min-w-0 flex-1 truncate',
                        isSelected && 'font-medium text-ink',
                      )}
                    >
                      {item.label}
                    </span>
                    {item.isDefault && (
                      <span className="shrink-0 type-caption text-muted-soft">
                        default
                      </span>
                    )}
                    {isSelected && (
                      <CheckIcon size={14} className="shrink-0 text-primary!" />
                    )}
                  </button>
                );
              })}
          </div>
        </div>
        <CommandFooter
          keys={[
            ['↵', variant === 'field' ? 'Select' : 'Compare'],
            ['esc', 'Close'],
          ]}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Last loaded branch log per checkout+base so switching threads doesn't collapse or flash stale branch headers. */
const branchLogCache = new LruMap<string, BranchLog | null>(20);

/**
 * The thread's branch and latest commits, loaded again after a commit, a push or a discard, when asked, and, for its
 * line count, when the thread's files change or the window regains focus.
 */
function useBranchLog(
  at: Checkout | null,
  git: GitActions,
  base: string | null,
  changes: FileChange[],
  checkoutKey: string | null,
  active = true,
) {
  const cacheKey = at && checkoutKey ? `${checkoutKey}\n${base ?? ''}` : null;
  const [entry, setEntry] = useState<{
    key: string | null;
    log: BranchLog | null;
  }>(() => ({
    key: cacheKey,
    log: (cacheKey && branchLogCache.get(cacheKey)) || null,
  }));

  const [reloads, setReloads] = useState(0);
  const shownKey = useRef<string | null>(null);
  // Commits made outside the panel, by the agent or in a terminal, change the unpushed count.
  const unpushed = git.state?.unpushed;
  const edits = changes.reduce((n, c) => n + c.hunks.length, 0);

  useEffect(() => {
    if (!at || !cacheKey || !active) return;
    let live = true;

    const load = () =>
      host.getBranchLog(at, base ?? undefined).then(
        l => {
          branchLogCache.set(cacheKey, l);
          if (live) setEntry({key: cacheKey, log: l});
        },
        () => {
          if (live) setEntry({key: cacheKey, log: null});
        },
      );

    // Switching checkouts or base refreshes right away; edits during a turn wait for a pause.
    const switched = shownKey.current !== cacheKey;
    shownKey.current = cacheKey;
    const timer = setTimeout(load, switched ? 0 : 200);
    window.addEventListener('focus', load);

    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener('focus', load);
    };
    // `edits` only triggers a refresh.
  }, [
    at,
    cacheKey,
    git.version,
    git.indexVersion,
    unpushed,
    reloads,
    base,
    edits,
    active,
  ]);

  const log = !cacheKey
    ? null
    : entry.key === cacheKey
      ? entry.log
      : (branchLogCache.get(cacheKey) ?? null);

  return at && log ? {...log, reload: () => setReloads(n => n + 1)} : null;
}

/** The project's git status (dirty count, ahead/behind, defaultBranch), refreshed alongside the panel's git state. */
function usePlaceStatus(
  place: Place | undefined,
  git: GitActions,
  active = true,
) {
  const [status, setStatus] = useState<WorktreeStatus | null>(null);
  const [reloads, setReloads] = useState(0);
  const projectId = place?.projectId;
  const pl = place?.placement;

  useEffect(() => {
    if (!projectId || !active) return;
    let live = true;
    host.getWorktreeStatus(projectId, pl).then(
      s => live && setStatus(s),
      () => undefined,
    );

    return () => {
      live = false;
    };
  }, [projectId, pl, git.version, git.indexVersion, reloads, active]);

  return {
    status,
    reload: () => setReloads(n => n + 1),
  };
}

/** Last loaded PR per checkout+branch so switching threads doesn't hide and re-show the PR glance strip. */
const branchPrCache = new LruMap<string, BranchPr | null>(30);

/** The branch's pull request, asked for again when the branch changes or after a commit or push. */
function useBranchPr(
  threadId: string | null,
  branch: string | null,
  version: number,
  checkoutKey: string | null,
  active = true,
) {
  const cacheKey = branch && checkoutKey ? `${checkoutKey}\n${branch}` : null;
  const [entry, setEntry] = useState<{
    key: string | null;
    pr: BranchPr | null;
  }>(() => ({
    key: cacheKey,
    pr: (cacheKey && branchPrCache.get(cacheKey)) || null,
  }));

  useEffect(() => {
    if (!threadId || !branch || !cacheKey || !active) return;
    let live = true;
    host.getBranchPr(threadId).then(
      p => {
        branchPrCache.set(cacheKey, p);
        if (live) setEntry({key: cacheKey, pr: p});
      },
      () => {
        if (live) setEntry({key: cacheKey, pr: null});
      },
    );

    return () => {
      live = false;
    };
  }, [threadId, branch, version, cacheKey, active]);

  // A pull request from the branch before a switch isn't this one's.
  if (!cacheKey) return null;

  return entry.key === cacheKey
    ? entry.pr
    : (branchPrCache.get(cacheKey) ?? null);
}
