import type {
  BranchStatus,
  FolderBranch,
  FolderTarget,
  MergeBlocked,
  Project,
  ThreadSummary,
  Workspace,
  Worktree,
  WorktreeResult,
  WorktreeStatus,
} from "@shared/types";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  CopyIcon,
  EyeIcon,
  FileDiffIcon,
  FolderOpenIcon,
  GitBranchIcon,
  GitForkIcon,
  GitMergeIcon,
  RefreshCwIcon,
  SquareTerminalIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertIcon,
  CheckIcon,
  ChevronRightIcon,
  ComposeIcon,
  MoreIcon,
  SpinnerIcon,
  TrashIcon,
} from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ProjectTabId } from "@/features/projects";
import { relativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { NewWorktreeDialog } from "./new-worktree-dialog";
import {
  SidebarAction,
  SidebarLabel,
  SidebarMeta,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
} from "./sidebar-parts";
import { ThreadRow } from "./thread-row";

const THREAD_LIMIT = 5;
/** The soft lavender of the theme's accent, behind the "shown" tag on a worktree. */
const SOFT_TILE = "bg-[color-mix(in_oklab,var(--color-accent-3),transparent_75%)]";
/** The project folder's icon: drawn like the worktrees' icons, with no tile, and only tinted the accent. The name stays
 * ink, so it isn't confused with the attention color of the behind count. */
const CURRENT_MARK = "text-[color-mix(in_oklab,var(--color-accent-3),var(--color-ink)_40%)]";
/** The small buttons under the project folder's row while it shows a worktree. */
const STRIP_BUTTON =
  "flex cursor-pointer items-center gap-1 rounded-(--radius-xs) border border-hairline-soft bg-surface/70 px-2 py-0.5 type-caption text-ink transition-colors hover:bg-surface disabled:cursor-default disabled:opacity-50";

/** A folder as the user would type it in a terminal, with the home folder as ~. */
const displayPath = (path: string) => path.replace(/^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/, "~");
/** Electron prefixes errors thrown in main; the message after it is the one meant for the user. */
const cleanError = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

interface Notice {
  result?: WorktreeResult;
  error?: string;
  /** The worktree the action was on; where the agent is sent to resolve conflicts, unless they are in the main checkout. */
  worktreeId?: string | null;
  /** The conflicts are in the main checkout, as after a merge into the default branch. */
  inMain?: boolean;
  /** How to run the action again once the user agrees to what blocked it. */
  again?: Again;
  /** A question before anything is done, e.g. whether to stash the folder's changes to switch its branch. */
  ask?: Ask;
}

interface Ask {
  headline: string;
  detail: string;
  /** The button that goes ahead; the other one cancels. */
  action: string;
  run: () => void;
}

/** A merge or update that can be run again with the go-ahead a blocked result asked for. */
interface Again {
  verb: "merge" | "update";
  run: (blocked: MergeBlocked) => Promise<WorktreeResult>;
}

type Run = (
  fn: () => Promise<WorktreeResult>,
  worktreeId?: string | null,
  inMain?: boolean,
  again?: Again,
) => Promise<void>;

/**
 * A project's threads. For a git project they are grouped under the current branch and each worktree, with what is
 * uncommitted and how far a worktree is from its base; moves between the groups happen from the group menus.
 */
export function ProjectThreads({
  project,
  workspace,
  open,
  collapsed,
  onToggle,
  onEditProject,
  onOpenThread,
  onOpenConflicts,
  onOpenTerminal,
}: {
  project: Project;
  workspace: Workspace;
  open: boolean;
  collapsed: Set<string>;
  onToggle: (key: string) => void;
  onEditProject: (project: Project, tab?: ProjectTabId) => void;
  onOpenThread?: () => void;
  onOpenConflicts?: (place: { projectId: string; worktreeId: string | null }) => void;
  /** Goes to a checkout and brings a terminal tab there to the front. */
  onOpenTerminal?: (place: { projectId: string; worktreeId: string | null }) => void;
}) {
  /** Opens the conflicts page for the current branch (null) or a worktree, when the app offers one. */
  const openConflicts = onOpenConflicts
    ? (worktreeId: string | null) => onOpenConflicts({ projectId: project.id, worktreeId })
    : undefined;
  /** Opens a terminal tab in the project folder (null) or a worktree, when the app offers them. */
  const openTerminal = onOpenTerminal
    ? (worktreeId: string | null) => () => onOpenTerminal({ projectId: project.id, worktreeId })
    : undefined;
  const active = workspace.activeProjectId === project.id;
  const threads = workspace.threads.filter((t) => t.projectId === project.id && !t.archivedAt);
  const drafting = active && workspace.activeThreadId === null;
  const draftWorktree = workspace.activeWorktreeId;

  // Anything that changes a group's state: a turn finishing, a worktree added or removed.
  const signature = [
    project.worktrees.map((w) => w.id).join(),
    ...workspace.threads.filter((t) => t.projectId === project.id).map((t) => `${t.id}${t.status}${t.updatedAt}`),
  ].join("|");
  const [status, reload] = useWorktreeStatus(project.id, open, signature);
  const [busy, setBusy] = useState(false);
  /** The groups as last drawn while idle. A move changes the workspace and the status in separate steps, and drawing
   * between them shows half-updated groups, so the sidebar holds still until both are in. */
  const settled = useRef<ReactNode[] | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [naming, setNaming] = useState(false);
  /** The project folder's group just after its branch changed, highlighted for a moment so the user sees it moved. */
  const [flash, setFlash] = useState(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  const run: Run = async (fn, worktreeId = null, inMain = false, again) => {
    setBusy(true);
    try {
      const result = await fn();
      setNotice({ result, worktreeId, inMain, again });
      if (result.switchBack) {
        // Switching back right after restarts the highlight instead of having the first timer cut it short.
        clearTimeout(flashTimer.current);
        setFlash(true);
        flashTimer.current = setTimeout(() => setFlash(false), 2500);
      }
    } catch (err) {
      setNotice({ error: cleanError(err) });
    } finally {
      await reload();
      setBusy(false);
    }
  };

  const grouped = status?.git === true || project.worktrees.length > 0;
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
          onMore={() => onEditProject(project, "threads")}
        />
      </ul>
    );
  }

  /** The project's first folder, where its branch is checked out and where a terminal would be opened. */
  const folder = project.artifacts.find((a) => a.kind === "folder")?.path ?? null;
  const where = folder ? displayPath(folder) : "The project folder";
  const showing = status?.showing ? project.worktrees.find((w) => w.id === status.showing?.worktreeId) : undefined;
  const showingBranch = showing?.repos.map((r) => r.branch).join(", ");
  const branchLabel = status?.branch ?? showingBranch ?? "detached HEAD";

  // Threads in the folder belong to a branch. Those whose branch the folder isn't on wait under that branch's own row,
  // until the folder is set to it again; the rest are the folder's.
  const inFolder = threads.filter((t) => t.worktreeId === null);
  const waitingFor = (t: ThreadSummary) => (status?.git && t.branch && t.branch !== status.branch ? t.branch : null);
  const currentThreads = inFolder.filter((t) => !waitingFor(t));
  const waiting = new Map<string, ThreadSummary[]>();
  for (const t of inFolder) {
    const branch = waitingFor(t);
    if (branch) waiting.set(branch, [...(waiting.get(branch) ?? []), t]);
  }

  /** Sets what the project folder shows, asking first to stash its uncommitted changes. */
  const setFolder = (target: FolderTarget, label: string) => {
    const go = (stash: boolean) => void run(() => window.rokura.setFolderBranch(project.id, target, { stash }));
    const dirty = status?.current.dirty ?? 0;
    if (dirty === 0) return go(false);
    const on = status?.branch ?? showingBranch;
    setNotice({
      ask: {
        headline: `${where} has ${dirty} uncommitted ${dirty === 1 ? "change" : "changes"}${on ? ` on ${on}` : ""}.`,
        detail: status?.branch
          ? `Stash them to switch to ${label}. They stay saved with ${status.branch}, and come back when the folder returns to it.`
          : `Stash them to switch to ${label}. They're kept in the stash list (git stash list).`,
        action: "Stash and switch",
        run: () => {
          setNotice(null);
          go(true);
        },
      },
    });
  };
  const labelOf = (target: FolderTarget) =>
    target.kind === "branch"
      ? target.branch
      : (project.worktrees.find((w) => w.id === target.worktreeId)?.repos[0]?.branch ?? "the worktree");
  const folderNewThread = () => void window.rokura.newThread(project.id, showing?.id);

  /** Opens a thread where the conflicts are (a worktree, or the current branch with null) and asks the agent to fix them. */
  const askAgent = async (worktreeId: string | null) => {
    const latest = threads.find((t) => t.worktreeId === worktreeId);
    if (latest) await window.rokura.openThread(latest.id);
    else await window.rokura.newThread(project.id, worktreeId ?? undefined);
    await window.rokura.sendMessage({
      text: "A merge here hit conflicts. Resolve them: look at `git status`, fix each conflicted file, stage them and finish the merge. Don't discard either side's changes without saying so.",
      attachments: [],
    });
    setNotice(null);
  };

  const currentGroup = (
    <div key="current">
      <FolderHeader
        groupKey={`${project.id}:current`}
        collapsed={collapsed}
        onToggle={onToggle}
        label={branchLabel}
        where={where}
        showing={!!showing}
        isDefault={!!status?.defaultBranch && status.branch === status.defaultBranch}
        base={status?.defaultBranch && status.branch !== status.defaultBranch ? status.defaultBranch : null}
        highlight={flash}
        status={status?.current}
        activity={activity(currentThreads)}
        onConflicts={openConflicts && (() => openConflicts(null))}
        picker={
          <FolderPicker
            projectId={project.id}
            where={where}
            current={status?.branch ?? null}
            showingId={showing?.id ?? null}
            worktrees={project.worktrees}
            disabled={busy}
            onPick={(target) => setFolder(target, labelOf(target))}
          />
        }
        menu={
          <>
            <DropdownMenuItem onClick={folderNewThread}>
              <ComposeIcon size={13} />
              New thread
            </DropdownMenuItem>
            {placeItems(project.id, null, folder, openTerminal?.(null))}
            <DropdownMenuSeparator />
            {openConflicts && status && hasConflicts(status.current) && (
              <DropdownMenuItem onClick={() => openConflicts(null)}>
                <GitMergeIcon size={13} />
                Resolve conflicts…
              </DropdownMenuItem>
            )}
            {status?.defaultBranch && status.branch && status.branch !== status.defaultBranch && (
              <DropdownMenuItem
                disabled={busy || status.current.behind === 0}
                onClick={() => {
                  // Conflicts land in the main checkout, which is where the agent is sent to resolve them.
                  const sync = (commit: boolean) =>
                    window.rokura.syncCurrent(project.id, { strategy: "merge", commit });
                  void run(() => sync(false), null, true, { verb: "update", run: (b) => sync(b.commit) });
                }}
              >
                <RefreshCwIcon size={13} />
                Update from {status.defaultBranch}
                {status.current.behind ? ` (${status.current.behind} new)` : ""}
              </DropdownMenuItem>
            )}
            {status?.defaultBranch && status.branch && status.branch !== status.defaultBranch && (
              <DropdownMenuItem
                disabled={busy || status.current.ahead === 0}
                onClick={() => {
                  const branch = status.branch;
                  const target = status.defaultBranch;
                  if (
                    !confirm(
                      `Merge ${branch} into ${target}?\nThe main checkout switches to ${target} for the merge and stays on it.`,
                    )
                  )
                    return;
                  const merge = (commit: boolean, setAside: boolean) =>
                    window.rokura.mergeCurrent(project.id, { commit, setAside });
                  void run(() => merge(false, false), null, true, {
                    verb: "merge",
                    run: (b) => merge(b.commit, b.setAside !== null),
                  });
                }}
              >
                <GitMergeIcon size={13} />
                Merge into {status.defaultBranch}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={busy} onClick={() => setNaming(true)}>
              <GitBranchIcon size={13} />
              New worktree…
            </DropdownMenuItem>
          </>
        }
        onNewThread={folderNewThread}
      />
      {showing && status?.showing && (
        <div className="mt-0.5 mb-1 flex flex-wrap items-center gap-1.5 pr-2 pl-[59px]">
          {status.showing.newCommits > 0 && (
            <button
              type="button"
              disabled={busy}
              className={STRIP_BUTTON}
              title={`${showingBranch} has ${status.showing.newCommits} new ${status.showing.newCommits === 1 ? "commit" : "commits"} in its worktree. Show them in ${where}`}
              onClick={() => setFolder({ kind: "worktree", worktreeId: showing.id }, showingBranch ?? "the worktree")}
            >
              <RefreshCwIcon size={11} />
              {status.showing.newCommits} new {status.showing.newCommits === 1 ? "commit" : "commits"}
            </button>
          )}
          {status.defaultBranch && (
            <button
              type="button"
              disabled={busy}
              className={STRIP_BUTTON}
              onClick={() => {
                const back = status.defaultBranch;
                if (back) setFolder({ kind: "branch", branch: back }, back);
              }}
            >
              <ArrowLeftIcon size={11} />
              Back to {status.defaultBranch}
            </button>
          )}
        </div>
      )}
      {!collapsed.has(`${project.id}:current`) && (
        <ul>
          <ThreadList
            project={project}
            threads={currentThreads}
            worktreeId={null}
            drafting={drafting && !draftWorktree}
            depth={1}
            activeThreadId={workspace.activeThreadId}
            onOpenThread={onOpenThread}
            onMore={() => onEditProject(project, "threads")}
          />
        </ul>
      )}
    </div>
  );

  const worktreeGroups = project.worktrees.map((w) => {
    const key = `${project.id}:${w.id}`;
    const repo = w.repos[0];
    const ws = status?.worktrees[w.id];
    const base = repo?.baseBranch ?? null;
    const own = threads.filter((t) => t.worktreeId === w.id);
    // Nothing left that its base lacks, after threads worked in it: a fresh worktree with no threads isn't "merged".
    const merged =
      !!base && !!ws && !ws.missing && ws.ahead === 0 && ws.dirty === 0 && !hasConflicts(ws) && own.length > 0;
    return {
      branch: repo?.branch ?? "",
      node: (
        <div key={w.id}>
          <GroupHeader
            groupKey={key}
            collapsed={collapsed}
            onToggle={onToggle}
            label={repo?.branch ?? "worktree"}
            isDefault={!!status?.defaultBranch && repo?.branch === status.defaultBranch}
            base={base}
            defaultBranch={status?.defaultBranch ?? null}
            threads={own}
            merged={merged}
            shownIn={showing?.id === w.id ? where : null}
            status={ws}
            problem={w.problem}
            activity={activity(own)}
            onConflicts={openConflicts && (() => openConflicts(w.id))}
            menu={worktreeMenu({
              project,
              worktree: w,
              base,
              busy,
              ws,
              run,
              own,
              merged,
              shown: showing?.id === w.id,
              onShow: () => setFolder({ kind: "worktree", worktreeId: w.id }, repo?.branch ?? "the worktree"),
              openConflicts: openConflicts && (() => openConflicts(w.id)),
              openTerminal: openTerminal?.(w.id),
            })}
            onNewThread={() => void window.rokura.newThread(project.id, w.id)}
          />
          {!collapsed.has(key) && (
            <ul>
              <ThreadList
                project={project}
                threads={own}
                worktreeId={w.id}
                drafting={drafting && draftWorktree === w.id}
                depth={1}
                activeThreadId={workspace.activeThreadId}
                onOpenThread={onOpenThread}
                onMore={() => onEditProject(project, "threads")}
              />
            </ul>
          )}
        </div>
      ),
    };
  });

  // The current branch comes first, on its own: it is what the user's terminal and editor see in the project's folder.
  // The worktrees follow under a divider, the default branch first, then by name, so a new one doesn't reshuffle them.
  const isDefaultBranch = (branch: string) => !!status?.defaultBranch && branch === status.defaultBranch;
  const sortedWorktrees = [...worktreeGroups].sort(
    (a, b) => Number(isDefaultBranch(b.branch)) - Number(isDefaultBranch(a.branch)) || a.branch.localeCompare(b.branch),
  );

  // Branches the folder left with threads on them sit with the folder, since that is where they come back to. The
  // divider only shows when there are worktrees under it.
  const waitingGroups = [...waiting.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([branch, own]) => {
      const key = `${project.id}:branch:${branch}`;
      return (
        <div key={key}>
          <WaitingBranchRow
            groupKey={key}
            collapsed={collapsed}
            onToggle={onToggle}
            branch={branch}
            where={where}
            count={own.length}
            busy={busy}
            onSet={() => setFolder({ kind: "branch", branch }, branch)}
          />
          {!collapsed.has(key) && (
            <ul className="opacity-70">
              <ThreadList
                project={project}
                threads={own}
                worktreeId={null}
                drafting={false}
                depth={1}
                activeThreadId={workspace.activeThreadId}
                onOpenThread={onOpenThread}
                onMore={() => onEditProject(project, "threads")}
              />
            </ul>
          )}
        </div>
      );
    });
  const nodes = [
    currentGroup,
    ...waitingGroups,
    sortedWorktrees.length > 0 ? (
      <div key="worktrees" className="flex items-center gap-2 pt-1.5 pr-2 pl-[37px]">
        <span
          className="type-caption font-medium text-muted-soft"
          title="Separate folders Rokura keeps, one branch each, for threads to work in. Your terminal won't see them unless you open them."
        >
          Worktrees
        </span>
        <hr className="h-px flex-1 border-0 bg-hairline-soft" />
      </div>
    ) : null,
    ...sortedWorktrees.map((g) => g.node),
  ];

  if (!busy) settled.current = nodes;

  return (
    <div className="mt-0.5 space-y-1">
      <div className="relative space-y-1" aria-busy={busy}>
        {busy && settled.current ? settled.current : nodes}
        {busy && (
          // A frosted layer over the groups: they stay readable but can't be clicked while the move runs.
          <div
            role="status"
            aria-label="Working"
            className="absolute -inset-0.5 z-10 flex cursor-progress items-center justify-center rounded-(--radius-sm) bg-surface-card/40 backdrop-blur-[3px] backdrop-saturate-150"
          >
            <SpinnerIcon size={16} className="text-muted-ink" />
          </div>
        )}
      </div>

      {naming && (
        <NewWorktreeDialog
          projectId={project.id}
          current={status?.branch ?? null}
          onClose={() => setNaming(false)}
          onCreate={async (input) => {
            // Errors stay in the dialog, so the user can fix the name or pick another branch.
            setBusy(true);
            try {
              setNotice({ result: await window.rokura.createWorktree(project.id, input) });
            } finally {
              await reload();
              setBusy(false);
            }
          }}
        />
      )}

      {notice && (
        <NoticeCard
          notice={notice}
          onDismiss={() => setNotice(null)}
          onSwitchBack={
            notice.result?.switchBack
              ? () => {
                  const back = notice.result!.switchBack!;
                  setNotice(null);
                  setFolder(back, labelOf(back));
                }
              : undefined
          }
          onResolve={
            notice.inMain || notice.worktreeId
              ? () => void askAgent(notice.inMain ? null : (notice.worktreeId ?? null))
              : undefined
          }
          onResolveManually={
            openConflicts && (notice.inMain || notice.worktreeId)
              ? () => {
                  openConflicts(notice.inMain ? null : (notice.worktreeId ?? null));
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
                  void run(() => again.run(blocked), notice.worktreeId, notice.inMain, again);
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
  base,
  busy,
  ws,
  run,
  own,
  merged,
  shown,
  onShow,
  openConflicts,
  openTerminal,
}: {
  project: Project;
  worktree: Worktree;
  base: string | null;
  busy: boolean;
  ws: BranchStatus | undefined;
  run: Run;
  own: ThreadSummary[];
  /** Its work is all in its base, so removing it is the likely next step and comes first. */
  merged: boolean;
  /** The project folder is showing its latest commit. */
  shown: boolean;
  /** Sets the project folder to show its latest commit. */
  onShow: () => void;
  openConflicts?: () => void;
  /** Goes to the worktree and brings a terminal tab there to the front. */
  openTerminal?: () => void;
}) {
  const branch = worktree.repos.map((r) => r.branch).join(", ");
  const usable = !busy && !worktree.problem;
  const remove = (
    <DropdownMenuItem
      variant="destructive"
      disabled={busy}
      onClick={() => {
        const dirty = ws?.dirty ?? 0;
        if (
          !confirm(
            `Remove the worktree for ${branch}?\nIts ${own.length} thread(s) move to the project folder. The branch is kept unless it is merged.`,
          )
        )
          return;
        const force = dirty > 0;
        if (
          force &&
          !confirm(
            `It has ${dirty} uncommitted ${dirty === 1 ? "change" : "changes"} that will be lost. Remove it anyway?`,
          )
        )
          return;
        void run(() => window.rokura.removeWorktree(project.id, worktree.id, { threads: "current", force }));
      }}
    >
      <TrashIcon size={13} />
      Remove worktree{merged ? " (merged)" : ""}
    </DropdownMenuItem>
  );
  return (
    <>
      <DropdownMenuItem
        onClick={() => void window.rokura.newThread(project.id, worktree.id)}
        disabled={!!worktree.problem}
      >
        <ComposeIcon size={13} />
        New thread
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!usable || shown} onClick={onShow}>
        <GitBranchIcon size={13} />
        {shown ? "Shown in project folder" : "Show in project folder"}
      </DropdownMenuItem>
      {placeItems(project.id, worktree.id, worktree.repos[0]?.path ?? null, openTerminal)}
      <DropdownMenuSeparator />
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
              window.rokura.syncWorktree(project.id, worktree.id, { strategy: "merge", commit });
            void run(() => sync(false), worktree.id, false, { verb: "update", run: (b) => sync(b.commit) });
          }}
        >
          <RefreshCwIcon size={13} />
          Update from {base}
          {ws?.behind ? ` (${ws.behind} new)` : ""}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        // `ahead` is counted against the worktree's base, which some worktrees don't have, so only trust a known zero.
        disabled={!usable || (!!base && ws?.ahead === 0)}
        onClick={() => {
          if (!confirm(`Merge ${branch} into the default branch?\nThe merge happens in the project folder.`)) return;
          const merge = (b: MergeBlocked) =>
            window.rokura.mergeWorktree(project.id, worktree.id, {
              commit: b.commit,
              switchMain: b.switchTo !== null,
            });
          void run(() => merge({ commit: false, switchTo: null, setAside: null }), worktree.id, true, {
            verb: "merge",
            run: merge,
          });
        }}
      >
        <GitMergeIcon size={13} />
        Merge into default branch
      </DropdownMenuItem>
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
function placeItems(projectId: string, worktreeId: string | null, path: string | null, openTerminal?: () => void) {
  const reveal = () =>
    void window.rokura.openPlace({ projectId, worktreeId }, "reveal").catch((err) => alert(cleanError(err)));
  const files = window.rokura.platform === "darwin" ? "Finder" : "file manager";
  return (
    <>
      <DropdownMenuSeparator />
      {openTerminal && (
        <DropdownMenuItem onClick={openTerminal}>
          <SquareTerminalIcon size={13} />
          Open terminal
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={reveal}>
        <FolderOpenIcon size={13} />
        Reveal in {files}
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!path} onClick={() => path && void navigator.clipboard.writeText(path)}>
        <CopyIcon size={13} />
        Copy path
      </DropdownMenuItem>
    </>
  );
}

/** Files conflict, or a merge or rebase waits to be finished. */
const hasConflicts = (s: BranchStatus) => s.conflicts > 0 || s.unfinished;

type Activity = "waiting" | "running" | "unread" | null;

/** The most pressing thing a group's threads are doing, shown on its header while it is folded. */
const activity = (threads: ThreadSummary[]): Activity =>
  threads.some((t) => t.status === "waiting")
    ? "waiting"
    : threads.some((t) => t.status === "running")
      ? "running"
      : threads.some((t) => t.unread)
        ? "unread"
        : null;

interface CaptionPart {
  text: string;
  attention?: boolean;
}

/**
 * The line under a group's branch. The badges on the line above say how it stands against its base, which is the
 * default branch unless named here as "vs <base>"; this line says what the group holds, and is cut from the end.
 */
function captionParts({
  where,
  isDefault,
  base,
  defaultBranch,
  threads,
  status,
  problem,
}: {
  /** The project folder's path; absent for a worktree, which the divider above already names. */
  where?: string;
  isDefault: boolean;
  base: string | null;
  defaultBranch: string | null;
  /** A worktree's threads: how many, and when one was last active. */
  threads?: ThreadSummary[];
  status?: BranchStatus;
  problem?: string | null;
}): CaptionPart[] {
  const parts: CaptionPart[] = where ? [{ text: where }] : [];
  if (problem) return [...parts, { text: problem, attention: true }];
  if (status?.missing) return [...parts, { text: "folder missing", attention: true }];
  if (isDefault) parts.push({ text: "default" });
  if (base && base !== defaultBranch) parts.push({ text: `vs ${base}` });
  if (threads) {
    const last = Math.max(0, ...threads.map((t) => t.updatedAt));
    parts.push({
      text: threads.length
        ? `${threads.length} ${threads.length === 1 ? "thread" : "threads"} · ${relativeTime(last)}`
        : "No threads yet",
    });
  }
  return parts;
}

function Caption({ parts }: { parts: CaptionPart[] }) {
  return (
    <>
      {parts.map((p, i) => (
        <span key={p.text} className={cn(p.attention && "text-attention")}>
          {i > 0 && <span className="text-muted-soft"> · </span>}
          {p.text}
        </span>
      ))}
    </>
  );
}

/** A group's conflicts, as a badge that opens the page to resolve them. Its own button, since the row's main button only
 * folds the group. The row's actions cover it on hover. */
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
          ? `${status.conflicts} ${status.conflicts === 1 ? "file has" : "files have"} conflicts. Resolve them`
          : "A merge is waiting to be finished"
      }
      aria-label={`Resolve conflicts on ${label}`}
      disabled={!onConflicts}
      onClick={onConflicts}
      className="mt-1.5 mr-2 flex shrink-0 cursor-pointer items-center self-start gap-0.5 rounded-(--radius-xs) px-1 type-caption text-attention tabular-nums hover:bg-hairline-soft"
    >
      <GitMergeIcon size={11} />
      {status.conflicts || "!"}
    </button>
  );
}

function GroupActions({ label, menu, onNewThread }: { label: string; menu: ReactNode; onNewThread: () => void }) {
  return (
    <SidebarRowActions className="[&_svg]:text-muted-ink">
      <DropdownMenu>
        <DropdownMenuTrigger render={<SidebarAction title="Branch actions" aria-label={`Actions for ${label}`} />}>
          <MoreIcon size={14} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={6} className="min-w-56">
          {menu}
        </DropdownMenuContent>
      </DropdownMenu>
      <SidebarAction onClick={onNewThread} title="New thread" aria-label={`New thread on ${label}`}>
        <ComposeIcon size={14} />
      </SidebarAction>
    </SidebarRowActions>
  );
}

function useWorktreeStatus(projectId: string, enabled: boolean, signature: string) {
  const [status, setStatus] = useState<WorktreeStatus | null>(null);
  const latest = useRef(0);
  const load = useCallback(async () => {
    // Several loads can be in flight at once; only the newest may land, or an old answer overwrites a new one.
    const id = ++latest.current;
    const next = await window.rokura.getWorktreeStatus(projectId).catch(() => undefined);
    if (next && id === latest.current) setStatus(next);
  }, [projectId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `signature` is what says the groups changed.
  useEffect(() => {
    if (enabled) load();
  }, [enabled, load, signature]);
  useEffect(() => {
    if (!enabled) return;
    // Commits and edits made outside the app show up when the user comes back to it.
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [enabled, load]);
  return [status, load] as const;
}

/** A worktree's row: its branch, where it comes from and how it stands, with its actions on hover. */
function GroupHeader({
  groupKey,
  collapsed,
  onToggle,
  label,
  isDefault,
  base,
  defaultBranch,
  threads,
  merged,
  shownIn,
  status,
  problem,
  activity,
  menu,
  onNewThread,
  onConflicts,
}: {
  groupKey: string;
  collapsed: Set<string>;
  onToggle: (key: string) => void;
  label: string;
  /** The group holds the default branch. */
  isDefault: boolean;
  /** What ahead and behind are counted against. */
  base: string | null;
  defaultBranch: string | null;
  /** Its threads, counted on the caption. */
  threads: ThreadSummary[];
  merged?: boolean;
  /** The project folder's path, while it shows this worktree's latest commit. */
  shownIn?: string | null;
  /** Shown while the group is folded, so a running or finished thread isn't hidden. */
  activity?: Activity;
  status?: BranchStatus;
  problem?: string | null;
  menu: ReactNode;
  onNewThread: () => void;
  /** Opens the page to resolve the group's conflicts; shown as a badge while it has any. */
  onConflicts?: () => void;
}) {
  const open = !collapsed.has(groupKey);
  const parts = captionParts({ isDefault, base, defaultBranch, threads, status, problem });
  const against = base ? `\nCompared with ${base}` : "";
  return (
    <SidebarRow className="h-auto">
      <SidebarRowMain
        className="items-start py-1 pl-[17px] text-muted-ink"
        onClick={() => onToggle(groupKey)}
        aria-expanded={open}
        title={`${label} · worktree${against}\n${parts.map((p) => p.text).join(" · ")}`}
      >
        <span className="flex h-5 shrink-0 items-center">
          <ChevronRightIcon
            size={10}
            className={cn("transition-transform duration-(--duration-fast) ease-(--ease-out)", open && "rotate-90")}
          />
        </span>
        <span className="flex size-5 shrink-0 items-center justify-center rounded-(--radius-xs)">
          <GitForkIcon size={12} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex h-5 min-w-0 items-center gap-1.5">
            <SidebarLabel>{label}</SidebarLabel>
            {!open && <ActivityMark activity={activity ?? null} />}
            {status && !problem && <Badges status={status} base={base} merged={!!merged} />}
          </span>
          <span className="flex min-w-0 items-center gap-1 type-caption text-muted-soft">
            <span className="truncate">
              <Caption parts={parts} />
            </span>
            {shownIn && (
              <span
                className={cn("flex shrink-0 items-center gap-0.5 rounded-full px-1.5 leading-4", SOFT_TILE)}
                title={`Its latest commit is showing in ${shownIn}`}
              >
                <GitBranchIcon size={9} />
                shown
              </span>
            )}
          </span>
        </span>
      </SidebarRowMain>
      <ConflictBadge status={status} label={label} onConflicts={onConflicts} />
      <GroupActions label={label} menu={menu} onNewThread={onNewThread} />
    </SidebarRow>
  );
}

/**
 * The project folder's row: the branch it is on, which the name sets as a picker, or the worktree whose commit it shows.
 * The chevron and icon fold its threads.
 */
function FolderHeader({
  groupKey,
  collapsed,
  onToggle,
  label,
  where,
  showing,
  isDefault,
  base,
  highlight,
  status,
  activity,
  picker,
  menu,
  onNewThread,
  onConflicts,
}: {
  groupKey: string;
  collapsed: Set<string>;
  onToggle: (key: string) => void;
  /** The folder's branch, or the branch of the worktree it shows. */
  label: string;
  /** The folder's path, as the user would type it. */
  where: string;
  /** It shows a worktree's latest commit rather than a branch of its own. */
  showing: boolean;
  isDefault: boolean;
  base: string | null;
  /** Briefly tinted after its branch changed; only a background, so it fades out and isn't mistaken for the selected row. */
  highlight?: boolean;
  status?: BranchStatus;
  activity?: Activity;
  /** The branch name as a trigger, for setting the folder's branch. */
  picker: ReactNode;
  menu: ReactNode;
  onNewThread: () => void;
  onConflicts?: () => void;
}) {
  const open = !collapsed.has(groupKey);
  const parts: CaptionPart[] = showing
    ? [{ text: where }, { text: "showing a worktree" }]
    : // The folder is always compared with the default branch, so its caption never needs to name it.
      captionParts({ where, isDefault, base, defaultBranch: base, status });
  const explain = showing
    ? `${where} shows ${label}'s latest commit.\nThe branch stays in its worktree; commit there.`
    : `${label} is checked out in ${where}.\nThat's what your terminal and editor see there.\nWorktrees run in their own folders, so they don't touch it.`;
  return (
    <div className={cn("rounded-(--radius-sm) transition-colors duration-500", highlight && "bg-hairline-soft")}>
      <SidebarRow className="h-auto">
        <div className="flex min-w-0 flex-1 items-start gap-1.5 py-1 pr-2 pl-[17px] type-small text-ink">
          <button
            type="button"
            className="flex shrink-0 cursor-pointer items-start gap-1.5"
            onClick={() => onToggle(groupKey)}
            aria-expanded={open}
            aria-label={open ? "Hide the project folder's threads" : "Show the project folder's threads"}
            title={explain}
          >
            <span className="flex h-5 items-center">
              <ChevronRightIcon
                size={10}
                className={cn("transition-transform duration-(--duration-fast) ease-(--ease-out)", open && "rotate-90")}
              />
            </span>
            <span className={cn("flex size-5 items-center justify-center rounded-(--radius-xs)", CURRENT_MARK)}>
              <GitBranchIcon size={12} />
            </span>
          </button>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex h-5 min-w-0 items-center gap-1.5">
              {picker}
              <span className="flex-1" />
              {!open && <ActivityMark activity={activity ?? null} />}
              {status && !showing && <Badges status={status} base={base} merged={false} />}
              {status && showing && status.dirty > 0 && (
                <SidebarMeta
                  title={`${status.dirty} ${status.dirty === 1 ? "file has" : "files have"} uncommitted changes`}
                  className="flex items-center gap-0.5"
                >
                  <FileDiffIcon size={11} className="text-accent-1" />
                  {status.dirty}
                </SidebarMeta>
              )}
            </span>
            <span className="truncate type-caption text-muted-soft" title={explain}>
              <Caption parts={parts} />
            </span>
          </span>
        </div>
        <ConflictBadge status={status} label={label} onConflicts={onConflicts} />
        <SidebarRowActions className="[&_svg]:text-muted-ink">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<SidebarAction title="Project folder actions" aria-label="Project folder actions" />}
            >
              <MoreIcon size={14} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={6} className="min-w-56">
              {menu}
            </DropdownMenuContent>
          </DropdownMenu>
          <SidebarAction onClick={onNewThread} title="New thread" aria-label="New thread in the project folder">
            <ComposeIcon size={14} />
          </SidebarAction>
        </SidebarRowActions>
      </SidebarRow>
    </div>
  );
}

/**
 * Sets the project folder's branch: any branch no worktree has, checked out the usual way, or a worktree's latest
 * commit, which leaves its branch in the worktree. Branches are loaded each time it opens.
 */
function FolderPicker({
  projectId,
  where,
  current,
  showingId,
  worktrees,
  disabled,
  onPick,
}: {
  projectId: string;
  where: string;
  /** The folder's branch; null while it shows a worktree or is detached. */
  current: string | null;
  showingId: string | null;
  worktrees: Worktree[];
  disabled: boolean;
  onPick: (target: FolderTarget) => void;
}) {
  const [branches, setBranches] = useState<FolderBranch[] | null>(null);
  const showing = worktrees.find((w) => w.id === showingId);
  const label = current ?? showing?.repos.map((r) => r.branch).join(", ") ?? "detached HEAD";
  const usable = worktrees.filter((w) => !w.problem && w.repos.length > 0);
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (!open) return;
        void window.rokura
          .listFolderBranches(projectId)
          .then(setBranches)
          .catch(() => setBranches([]));
      }}
    >
      <DropdownMenuTrigger
        disabled={disabled}
        title="Set project folder branch"
        className="-ml-1 flex min-w-0 cursor-pointer items-center gap-0.5 rounded-(--radius-xs) px-1 font-medium hover:bg-hairline-soft aria-expanded:bg-hairline-soft"
      >
        {showing && <EyeIcon size={12} className="mr-0.5 shrink-0 text-muted-ink" />}
        <span className="truncate">{label}</span>
        <ChevronDownIcon size={12} className="shrink-0 text-muted-ink" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={4} className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Set project folder branch</DropdownMenuLabel>
          <p className="px-2 pb-1.5 type-caption text-muted-soft">What your terminal and editor see in {where}.</p>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Branches</DropdownMenuLabel>
          {branches === null && (
            <p className="flex items-center gap-1.5 px-2 py-1.5 type-caption text-muted-soft">
              <SpinnerIcon size={11} />
              Loading branches
            </p>
          )}
          {branches?.length === 0 && <p className="px-2 py-1.5 type-caption text-muted-soft">No other branches</p>}
          {branches?.map((b) => (
            <DropdownMenuItem key={b.name} onClick={() => onPick({ kind: "branch", branch: b.name })}>
              <GitBranchIcon size={13} />
              <span className="flex-1 truncate">{b.name}</span>
              {b.isDefault && <span className="type-caption text-muted-soft">default</span>}
              {b.name === current && <CheckIcon size={12} />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        {usable.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>From a worktree</DropdownMenuLabel>
              <p className="px-2 pb-1 type-caption text-muted-soft">
                Shows its latest commit. The branch stays in its worktree.
              </p>
              {usable.map((w) => (
                <DropdownMenuItem key={w.id} onClick={() => onPick({ kind: "worktree", worktreeId: w.id })}>
                  <GitForkIcon size={13} />
                  <span className="flex-1 truncate">{w.repos.map((r) => r.branch).join(", ")}</span>
                  {w.id === showingId && <CheckIcon size={12} />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A branch the project folder left while threads were on it: a dimmed row holding them until the folder is set to that
 * branch again. They can be read, but not continued, in the meantime.
 */
function WaitingBranchRow({
  groupKey,
  collapsed,
  onToggle,
  branch,
  where,
  count,
  busy,
  onSet,
}: {
  groupKey: string;
  collapsed: Set<string>;
  onToggle: (key: string) => void;
  branch: string;
  where: string;
  count: number;
  busy: boolean;
  onSet: () => void;
}) {
  const open = !collapsed.has(groupKey);
  return (
    <SidebarRow className="h-auto">
      <SidebarRowMain
        className="items-start py-1 pl-[17px] text-muted-soft"
        onClick={() => onToggle(groupKey)}
        aria-expanded={open}
        title={`${branch} isn't checked out anywhere. Its threads continue once ${where} is set to it.`}
      >
        <span className="flex h-5 shrink-0 items-center">
          <ChevronRightIcon
            size={10}
            className={cn("transition-transform duration-(--duration-fast) ease-(--ease-out)", open && "rotate-90")}
          />
        </span>
        <span className="flex size-5 shrink-0 items-center justify-center rounded-(--radius-xs)">
          <GitBranchIcon size={12} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex h-5 items-center">
            <SidebarLabel>{branch}</SidebarLabel>
          </span>
          <span className="truncate type-caption">
            Not checked out · {count} {count === 1 ? "thread" : "threads"}
          </span>
        </span>
      </SidebarRowMain>
      <SidebarRowActions className="[&_svg]:text-muted-ink">
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarAction title="Branch actions" aria-label={`Actions for ${branch}`} />}>
            <MoreIcon size={14} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} className="min-w-56">
            <DropdownMenuItem disabled={busy} onClick={onSet}>
              <GitBranchIcon size={13} />
              Set as project folder branch
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarRowActions>
    </SidebarRow>
  );
}

/** Uncommitted files, and commits ahead of and behind the base branch, with GitHub-style icons; or a check once the
 * branch's work is all in its base. */
function Badges({ status, base, merged }: { status: BranchStatus; base: string | null; merged: boolean }) {
  if (status.missing) return null;
  const against = base ?? "the base branch";
  if (merged)
    return (
      <SidebarMeta title={`Merged into ${against}`} className="flex items-center">
        <CheckIcon size={11} />
      </SidebarMeta>
    );
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {status.dirty > 0 && (
        <SidebarMeta
          title={`${status.dirty} ${status.dirty === 1 ? "file has" : "files have"} uncommitted changes`}
          className="flex items-center gap-0.5"
        >
          <FileDiffIcon size={11} className="text-accent-1" />
          {status.dirty}
        </SidebarMeta>
      )}
      {status.ahead > 0 && (
        <SidebarMeta title={`${status.ahead} commits not in ${against}`} className="flex items-center gap-0.5">
          <ArrowUpIcon size={11} />
          {status.ahead}
        </SidebarMeta>
      )}
      {status.behind > 0 && (
        <SidebarMeta
          title={`${status.behind} commits in ${against} you don't have`}
          className="flex items-center gap-0.5 text-attention"
        >
          <ArrowDownIcon size={11} />
          {status.behind}
        </SidebarMeta>
      )}
    </span>
  );
}

/** A folded group's threads at a glance, with the same marks as the thread rows. */
function ActivityMark({ activity }: { activity: Activity }) {
  if (activity === "running") return <SpinnerIcon size={11} className="shrink-0 text-muted-ink" />;
  if (activity === "waiting")
    return (
      <span
        className="size-2 shrink-0 rounded-full bg-attention shadow-[0_0_0_3px_var(--color-attention-ring)]"
        title="A thread needs approval"
      />
    );
  if (activity === "unread")
    return <span className="size-2 shrink-0 rounded-full bg-unread" title="A thread finished, not read yet" />;
  return null;
}

function ThreadList({
  project,
  threads,
  worktreeId,
  drafting,
  depth,
  activeThreadId,
  onOpenThread,
  onMore,
}: {
  project: Project;
  threads: ThreadSummary[];
  worktreeId: string | null;
  drafting: boolean;
  depth: 0 | 1;
  activeThreadId: string | null;
  onOpenThread?: () => void;
  onMore: () => void;
}) {
  const pad = depth ? "pl-[41px]" : "pl-[29px]";
  // Newest first by creation, so a thread keeps its place when it gets new activity.
  const ordered = [...threads].sort((a, b) => b.createdAt - a.createdAt);
  return (
    <>
      {drafting && (
        <li>
          <SidebarRow active>
            <span
              className={cn(
                "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 pr-2 text-left type-small",
                pad,
              )}
            >
              <SidebarLabel className="text-muted-ink italic">New thread</SidebarLabel>
            </span>
          </SidebarRow>
        </li>
      )}
      {ordered.slice(0, THREAD_LIMIT).map((thread) => (
        <ThreadRow
          key={thread.id}
          thread={thread}
          active={activeThreadId === thread.id}
          onOpen={onOpenThread}
          depth={depth}
        />
      ))}
      {threads.length > THREAD_LIMIT && (
        <li>
          <button
            type="button"
            className={cn(
              "flex h-6 w-full cursor-pointer items-center gap-1 rounded-(--radius-sm) pr-2 text-left type-caption text-muted-soft hover:bg-surface-card hover:text-ink",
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
      {/* Under a group header, its compose button starts a thread; only an ungrouped project needs a row for it. */}
      {threads.length === 0 && !drafting && depth === 0 && (
        <li>
          <button
            type="button"
            className={cn(
              "h-7 w-full cursor-pointer rounded-(--radius-sm) pr-2 text-left type-small text-muted-ink hover:bg-surface-card hover:text-ink",
              pad,
            )}
            onClick={() => void window.rokura.newThread(project.id, worktreeId ?? undefined)}
          >
            Start a thread
          </button>
        </li>
      )}
    </>
  );
}

function NoticeCard({
  notice,
  onDismiss,
  onSwitchBack,
  onResolve,
  onResolveManually,
  onFix,
}: {
  notice: Notice;
  onDismiss: () => void;
  /** Puts the project folder back to what it showed before. */
  onSwitchBack?: () => void;
  onResolve?: () => void;
  /** Opens the page to resolve the conflicts by hand. */
  onResolveManually?: () => void;
  /** Agrees to what a blocked merge needs, e.g. committing first, and runs it again. */
  onFix?: () => void;
}) {
  const { result, error } = notice;
  const blocked = result?.blocked ?? null;
  const conflicts = result?.conflicts ?? [];
  const warnings = result?.warnings ?? [];
  const warn = Boolean(error) || blocked !== null || warnings.length > 0 || !!notice.ask;
  const verb = notice.again?.verb ?? "merge";
  const fixLabel = blocked
    ? [
        blocked.commit && "commit",
        blocked.setAside && `set aside ${blocked.setAside}'s changes`,
        blocked.switchTo && `switch to ${blocked.switchTo}`,
        verb,
      ]
        .filter(Boolean)
        .join(", ")
        .replace(new RegExp(`, ${verb}$`), ` and ${verb}`)
        .replace(/^./, (c) => c.toUpperCase())
    : "";
  const buttonClass =
    "cursor-pointer rounded-(--radius-xs) border border-hairline-soft bg-surface/70 px-2.5 py-1 type-small text-ink transition-colors hover:bg-surface";
  // Conflicts, a blocked action and warnings need a look, so those stay; anything else lingers a while, and holds still
  // while the pointer is on it.
  const ask = notice.ask;
  const sticky = conflicts.length > 0 || blocked !== null || warnings.length > 0 || !!ask;
  const duration = error ? 14000 : 9000;
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const left = useRef(duration);
  const since = useRef(0);
  const start = useCallback(() => {
    since.current = Date.now();
    timer.current = setTimeout(() => dismiss.current(), left.current);
  }, []);
  const pause = useCallback(() => {
    if (timer.current === undefined) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    left.current = Math.max(1500, left.current - (Date.now() - since.current));
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new notice restarts the timer
  useEffect(() => {
    if (sticky) return;
    left.current = duration;
    start();
    return () => {
      clearTimeout(timer.current);
      timer.current = undefined;
    };
  }, [notice, sticky, duration, start]);
  // The first sentence is the headline; whatever follows it is detail.
  const text = error ?? result?.message ?? "";
  // A blocked merge reads "Can't merge yet: <reason>."; the part before the colon is the headline.
  const colon = blocked ? text.indexOf(": ") : -1;
  const cut = error ? -1 : colon > 0 ? colon : text.indexOf(". ");
  const headline = ask
    ? ask.headline
    : colon > 0
      ? `${text.slice(0, colon)}.`
      : cut > 0
        ? text.slice(0, cut + 1)
        : text;
  const detail = ask ? ask.detail : cut > 0 ? text.slice(cut + 2).replace(/^./, (c) => c.toUpperCase()) : "";
  return createPortal(
    <div
      role="status"
      onMouseEnter={sticky ? undefined : pause}
      onMouseLeave={sticky ? undefined : start}
      className="group fixed top-4 right-4 z-50 w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-hairline-soft bg-surface shadow-lg type-small [-webkit-app-region:no-drag] animate-in fade-in slide-in-from-top-2"
    >
      <div className="flex items-start gap-3 px-4 py-3.5">
        <span
          className={cn(
            "mt-px flex size-5 shrink-0 items-center justify-center rounded-full text-surface",
            warn ? "bg-muted-ink" : "bg-ink",
          )}
        >
          {warn ? <AlertIcon size={12} /> : <CheckIcon size={12} />}
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="whitespace-normal font-medium text-ink">{headline}</p>
          {detail && <p className="whitespace-normal text-muted-ink">{detail}</p>}
          {warnings.map((w) => (
            <p key={w} className="whitespace-normal text-muted-ink">
              {w}
            </p>
          ))}
          {conflicts.length > 0 && (
            <p className="whitespace-normal text-muted-ink">Conflicts: {conflicts.join(", ")}</p>
          )}
          {ask && (
            <div className="flex flex-wrap gap-1.5 pt-1.5">
              <button type="button" className={buttonClass} onClick={ask.run}>
                {ask.action}
              </button>
              <button type="button" className={buttonClass} onClick={onDismiss}>
                Cancel
              </button>
            </div>
          )}
          {blocked && onFix && (
            <div className="pt-1.5">
              <button type="button" className={buttonClass} onClick={onFix}>
                {fixLabel}
              </button>
            </div>
          )}
          {conflicts.length > 0 && (onResolve || onResolveManually) && (
            <div className="flex flex-wrap gap-1.5 pt-1.5">
              {onResolveManually && (
                <button type="button" className={buttonClass} onClick={onResolveManually}>
                  Resolve manually
                </button>
              )}
              {onResolve && (
                <button type="button" className={buttonClass} onClick={onResolve}>
                  Ask the agent to resolve
                </button>
              )}
            </div>
          )}
        </div>
        <div className="-mr-1 flex shrink-0 items-center gap-1 self-center">
          {onSwitchBack && (
            <button type="button" className={buttonClass} onClick={onSwitchBack}>
              Switch back
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss"
            className="flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-ink transition-colors hover:bg-hairline-soft hover:text-ink"
          >
            <XIcon size={13} />
          </button>
        </div>
      </div>
      {!sticky && (
        // Time left before it goes away; it stops while the pointer is on the card.
        <div
          key={`${notice.result?.message ?? ""}${notice.error ?? ""}`}
          className="absolute inset-x-0 bottom-0 h-px origin-left bg-ink/20 group-hover:[animation-play-state:paused]"
          style={{ animation: `toast-countdown ${duration}ms linear forwards` }}
        />
      )}
    </div>,
    document.body,
  );
}
