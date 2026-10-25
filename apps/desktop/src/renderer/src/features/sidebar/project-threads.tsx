import type {
  BranchStatus,
  LocalBranch,
  MergeBlocked,
  Project,
  ThreadSummary,
  Workspace,
  Worktree,
  WorktreeResult,
  WorktreeStatus,
} from "@shared/types";
import {
  ChevronDownIcon,
  CopyIcon,
  FileDiffIcon,
  FolderOpenIcon,
  GitBranchIcon,
  GitForkIcon,
  GitMergeIcon,
  LaptopIcon,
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
  PencilIcon,
  PlusIcon,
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
import { SidebarAction, SidebarLabel, SidebarMeta, SidebarRow, SidebarRowActions } from "./sidebar-parts";
import { ThreadRow } from "./thread-row";

const THREAD_LIMIT = 5;
/** A branch, as a small pill beside a place's name. */
const BRANCH_CHIP =
  "flex min-w-0 shrink items-center gap-0.5 rounded-full bg-hairline-soft px-1.5 type-caption leading-4 text-muted-ink";

/** A folder as the user would type it in a terminal, with the home folder as ~. */
const displayPath = (path: string) => path.replace(/^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/, "~");
/** Electron prefixes errors thrown in main; the message after it is the one meant for the user. */
const cleanError = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
/** A worktree's branches, each once: one per repository, usually all the same. */
const branchesOf = (w: Worktree) => [...new Set(w.repos.map((r) => r.branch))].join(", ");

interface Notice {
  result?: WorktreeResult;
  error?: string;
  /** The place the action was on (null for Local); where the agent is sent to resolve conflicts. */
  worktreeId?: string | null;
  /** The conflicts are in Local, as after a merge into the default branch. */
  inLocal?: boolean;
  /** How to run the action again once the user agrees to what blocked it. */
  again?: Again;
}

/** A merge or update that can be run again with the go-ahead a blocked result asked for. */
interface Again {
  verb: "merge" | "update";
  run: (blocked: MergeBlocked) => Promise<WorktreeResult>;
}

type Run = (
  fn: () => Promise<WorktreeResult>,
  worktreeId?: string | null,
  inLocal?: boolean,
  again?: Again,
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
}: {
  project: Project;
  workspace: Workspace;
  open: boolean;
  onEditProject: (project: Project, tab?: ProjectTabId) => void;
  onOpenThread?: () => void;
  onOpenConflicts?: (place: { projectId: string; worktreeId: string | null }) => void;
  /** Goes to a place and brings a terminal tab there to the front. */
  onOpenTerminal?: (place: { projectId: string; worktreeId: string | null }) => void;
}) {
  /** Opens the conflicts page for Local (null) or a worktree, when the app offers one. */
  const openConflicts = onOpenConflicts
    ? (worktreeId: string | null) => onOpenConflicts({ projectId: project.id, worktreeId })
    : undefined;
  /** Opens a terminal tab in Local (null) or a worktree, when the app offers them. */
  const openTerminal = onOpenTerminal
    ? (worktreeId: string | null) => () => onOpenTerminal({ projectId: project.id, worktreeId })
    : undefined;
  const active = workspace.activeProjectId === project.id;
  const threads = workspace.threads.filter((t) => t.projectId === project.id && !t.archivedAt);
  const drafting = active && workspace.activeThreadId === null;
  const draftWorktree = workspace.activeWorktreeId;

  // Anything that changes a place's state: a turn finishing, a worktree added or removed.
  const signature = [
    project.worktrees.map((w) => w.id).join(),
    ...workspace.threads.filter((t) => t.projectId === project.id).map((t) => `${t.id}${t.status}${t.updatedAt}`),
  ].join("|");
  const [status, reload] = useWorktreeStatus(project.id, open, signature);
  const [busy, setBusy] = useState(false);
  /** The places as last drawn while idle. A move changes the workspace and the status in separate steps, and drawing
   * between them shows half-updated places, so the sidebar holds still until both are in. */
  const settled = useRef<ReactNode[] | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [naming, setNaming] = useState(false);
  /** The worktree whose name is being edited in place. */
  const [renaming, setRenaming] = useState<string | null>(null);

  const run: Run = async (fn, worktreeId = null, inLocal = false, again) => {
    setBusy(true);
    try {
      setNotice({ result: await fn(), worktreeId, inLocal, again });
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

  /** The project's first folder: Local's path, where its terminal opens. */
  const folder = project.artifacts.find((a) => a.kind === "folder")?.path ?? null;
  const defaultBranch = status?.defaultBranch ?? null;
  const localBranch = status?.branch ?? null;
  /** What Local updates from and merges into: the default branch, unless Local is on it. */
  const localBase = localBranch && defaultBranch && localBranch !== defaultBranch ? defaultBranch : null;
  /**
   * A worktree holding the default branch while Local is on another one. Older versions of the app left projects like
   * this; git won't check a branch out twice, so Local can't switch to the default branch or merge into it until the
   * two trade branches.
   */
  const stuck = (w: Worktree) =>
    !!defaultBranch && localBranch !== defaultBranch && !w.problem && w.repos.some((r) => r.branch === defaultBranch);

  /** Opens a thread where the conflicts are (a worktree, or Local with null) and asks the agent to fix them. */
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

  const localNewThread = () => void window.rokura.newThread(project.id);
  const localGroup = (
    <div key="local">
      <PlaceHeader
        kind="local"
        name="Local"
        tooltip={[
          `Local · ${folder ? displayPath(folder) : "the project's folders"}`,
          "Your own checkout: what your terminal and editor see.",
          localBranch ? `On ${localBranch}.` : "Not on a branch (detached HEAD).",
        ].join("\n")}
        branch={
          <BranchPicker
            projectId={project.id}
            current={localBranch}
            disabled={busy}
            onPick={(branch) => void run(() => window.rokura.checkoutLocal(project.id, branch))}
            onNewWorktree={() => setNaming(true)}
          />
        }
        status={status?.current}
        base={localBase}
        merged={false}
        onConflicts={openConflicts && (() => openConflicts(null))}
        onNewThread={localNewThread}
        menu={
          <>
            <DropdownMenuItem onClick={localNewThread}>
              <ComposeIcon size={13} />
              New thread
            </DropdownMenuItem>
            <DropdownMenuItem disabled={busy} onClick={() => setNaming(true)}>
              <PlusIcon size={13} />
              New worktree…
            </DropdownMenuItem>
            {placeItems(project.id, null, folder, openTerminal?.(null))}
            {openConflicts && status && hasConflicts(status.current) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => openConflicts(null)}>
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
                    // Conflicts land in Local, which is where the agent is sent to resolve them.
                    const sync = (commit: boolean) =>
                      window.rokura.syncCurrent(project.id, { strategy: "merge", commit });
                    void run(() => sync(false), null, true, { verb: "update", run: (b) => sync(b.commit) });
                  }}
                >
                  <RefreshCwIcon size={13} />
                  Update from {localBase}
                  {status.current.behind ? ` (${status.current.behind} new)` : ""}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={busy || status.current.ahead === 0 || project.worktrees.some(stuck)}
                  onClick={() => {
                    if (
                      !confirm(
                        `Merge ${localBranch} into ${localBase}?\nLocal switches to ${localBase} for the merge and stays on it.`,
                      )
                    )
                      return;
                    const merge = (commit: boolean) => window.rokura.mergeCurrent(project.id, { commit });
                    void run(() => merge(false), null, true, { verb: "merge", run: (b) => merge(b.commit) });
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
          threads={threads.filter((t) => t.worktreeId === null)}
          worktreeId={null}
          drafting={drafting && !draftWorktree}
          depth={1}
          activeThreadId={workspace.activeThreadId}
          onOpenThread={onOpenThread}
          onMore={() => onEditProject(project, "threads")}
        />
      </ul>
    </div>
  );

  // Worktrees follow Local in the order they were made, so a new one doesn't reshuffle the others.
  const worktreeGroups = [...project.worktrees]
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((w) => {
      const ws = status?.worktrees[w.id];
      const branch = branchesOf(w);
      const base = w.repos[0]?.baseBranch ?? null;
      const own = threads.filter((t) => t.worktreeId === w.id);
      // Nothing left that its base lacks, after threads worked in it: a fresh worktree with no threads isn't "merged".
      const merged =
        !!base && !!ws && !ws.missing && ws.ahead === 0 && ws.dirty === 0 && !hasConflicts(ws) && own.length > 0;
      const blocked = stuck(w);
      const last = Math.max(0, ...own.map((t) => t.updatedAt));
      return (
        <div key={w.id}>
          <PlaceHeader
            kind="worktree"
            name={w.name}
            tooltip={[
              `${w.name} · worktree`,
              "A separate folder Rokura keeps for its threads.",
              `On ${branch}${base && base !== defaultBranch ? `, made from ${base}` : ""}.`,
              own.length
                ? `${own.length} ${own.length === 1 ? "thread" : "threads"}, last active ${relativeTime(last)}`
                : "No threads yet",
            ].join("\n")}
            branch={
              // A worktree named after its branch doesn't need the branch twice.
              w.name !== branch && (
                <span className={BRANCH_CHIP} title={`On ${branch}`}>
                  <GitBranchIcon size={9} className="shrink-0" />
                  <span className="truncate">{branch}</span>
                </span>
              )
            }
            renaming={renaming === w.id}
            onRename={(name) => {
              setRenaming(null);
              if (name === null || name === w.name) return;
              void window.rokura
                .renameWorktree(project.id, w.id, name)
                .catch((err) => setNotice({ error: cleanError(err) }));
            }}
            onStartRename={() => setRenaming(w.id)}
            status={ws}
            base={base}
            merged={merged}
            problem={w.problem ?? (blocked ? `${defaultBranch} is checked out here, so Local can't use it` : null)}
            onConflicts={openConflicts && (() => openConflicts(w.id))}
            onNewThread={() => void window.rokura.newThread(project.id, w.id)}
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
              onRename: () => setRenaming(w.id),
              openConflicts: openConflicts && (() => openConflicts(w.id)),
              openTerminal: openTerminal?.(w.id),
            })}
          />
          {blocked && localBranch && (
            <RepairCard
              text={`${defaultBranch} is checked out in this worktree, so Local can't switch to it or merge into it. Swap them: Local takes ${defaultBranch} and this worktree takes ${localBranch}, each with its threads.`}
              action="Swap with Local"
              disabled={busy}
              onRun={() => void run(() => window.rokura.swapWithLocal(project.id, w.id))}
            />
          )}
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
        </div>
      );
    });

  const nodes = [localGroup, ...worktreeGroups];
  if (!busy) settled.current = nodes;

  return (
    <div className="mt-0.5 space-y-1">
      <div className="relative space-y-1" aria-busy={busy}>
        {busy && settled.current ? settled.current : nodes}
        {busy && (
          // A frosted layer over the places: they stay readable but can't be clicked while the change runs.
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
          current={localBranch}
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
          onResolve={
            notice.inLocal || notice.worktreeId
              ? () => void askAgent(notice.inLocal ? null : (notice.worktreeId ?? null))
              : undefined
          }
          onResolveManually={
            openConflicts && (notice.inLocal || notice.worktreeId)
              ? () => {
                  openConflicts(notice.inLocal ? null : (notice.worktreeId ?? null));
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
                  void run(() => again.run(blocked), notice.worktreeId, notice.inLocal, again);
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
  onRename,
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
  onRename: () => void;
  openConflicts?: () => void;
  /** Goes to the worktree and brings a terminal tab there to the front. */
  openTerminal?: () => void;
}) {
  const usable = !busy && !worktree.problem;
  const target = defaultBranch ?? "the default branch";
  const remove = (
    <DropdownMenuItem
      variant="destructive"
      disabled={busy}
      onClick={() => {
        const dirty = ws?.dirty ?? 0;
        const threads = own.length === 1 ? "Its thread moves" : `Its ${own.length} threads move`;
        if (
          !confirm(
            `Remove ${worktree.name}?\n${threads} to Local. Its branch ${branch} is deleted only if everything on it is merged.`,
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
        void run(() => window.rokura.removeWorktree(project.id, worktree.id, { threads: "local", force }));
      }}
    >
      <TrashIcon size={13} />
      Remove worktree{merged ? " (merged)" : ""}…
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
      <DropdownMenuItem onClick={onRename}>
        <PencilIcon size={13} />
        Rename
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
      {!blocked && (
        <DropdownMenuItem
          // `ahead` is counted against the worktree's base, which some worktrees don't have, so only trust a known zero.
          disabled={!usable || (!!base && ws?.ahead === 0)}
          onClick={() => {
            if (
              !confirm(
                `Merge ${branch} into ${target}?\nThe merge happens in Local. Then ${worktree.name} is removed and its threads move to Local.`,
              )
            )
              return;
            const merge = (b: MergeBlocked) =>
              window.rokura.mergeWorktree(project.id, worktree.id, {
                commit: b.commit,
                switchMain: b.switchTo !== null,
              });
            void run(() => merge({ commit: false, switchTo: null }), worktree.id, true, {
              verb: "merge",
              run: merge,
            });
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

/** A problem with a place's folder, as a mark on its row; the words are in its tooltip. */
function ProblemMark({ text }: { text: string }) {
  return (
    <span className="flex shrink-0 items-center text-attention" title={text} role="img" aria-label={text}>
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
          ? `${status.conflicts} ${status.conflicts === 1 ? "file has" : "files have"} conflicts. Resolve them`
          : "A merge is waiting to be finished"
      }
      aria-label={`Resolve conflicts in ${label}`}
      disabled={!onConflicts}
      onClick={onConflicts}
      className="mr-2 flex shrink-0 cursor-pointer items-center gap-0.5 rounded-(--radius-xs) px-1 type-caption text-attention tabular-nums hover:bg-hairline-soft"
    >
      <GitMergeIcon size={11} />
      {status.conflicts || "!"}
    </button>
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: `signature` is what says the places changed.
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

/**
 * A place's row: Local or a worktree, its name, the branch it has checked out and how it stands, with its actions on
 * hover. Local and worktrees look alike on purpose: both are places threads work in.
 */
function PlaceHeader({
  kind,
  name,
  tooltip,
  branch,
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
}: {
  kind: "local" | "worktree";
  name: string;
  tooltip: string;
  /** The branch beside the name: Local's picker, or a worktree's label. */
  branch: ReactNode;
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
}) {
  const [draft, setDraft] = useState(name);
  const Icon = kind === "local" ? LaptopIcon : GitForkIcon;
  const trouble = problem ?? (status?.missing ? "Folder missing" : null);
  return (
    <SidebarRow header>
      <div className="flex h-full min-w-0 flex-1 items-center gap-1.5 pr-2 pl-[4px] type-small text-body-strong">
        <span className="flex size-5 shrink-0 items-center justify-center text-muted-ink" title={tooltip}>
          <Icon size={12} />
        </span>
        {renaming ? (
          <input
            className="mr-1 h-6 min-w-0 flex-1 rounded-(--radius-xs) border border-hairline-strong bg-surface px-1 type-small text-ink outline-3 outline-focus-ring outline-solid"
            aria-label="Worktree name"
            value={draft}
            // biome-ignore lint/a11y/noAutofocus: renaming starts from an explicit action, so the field should take focus.
            autoFocus
            onFocus={(e) => {
              setDraft(name);
              e.currentTarget.select();
            }}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => onRename?.(draft.trim() || null)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") onRename?.(null);
            }}
          />
        ) : (
          <>
            {onStartRename ? (
              <button
                type="button"
                className="min-w-0 shrink cursor-default truncate text-left font-medium"
                title={`${tooltip}\nDouble-click to rename.`}
                onDoubleClick={onStartRename}
              >
                {name}
              </button>
            ) : (
              <span className="min-w-0 shrink truncate font-medium" title={tooltip}>
                {name}
              </span>
            )}
            {branch}
            <span className="flex-1" />
            {trouble ? (
              <ProblemMark text={trouble} />
            ) : (
              status && <Badges status={status} base={base} merged={merged} />
            )}
          </>
        )}
      </div>
      {!renaming && (
        <>
          <ConflictBadge status={status} label={name} onConflicts={onConflicts} />
          <SidebarRowActions header>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<SidebarAction title={`${name} actions`} aria-label={`Actions for ${name}`} />}
              >
                <MoreIcon size={14} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" sideOffset={6} className="min-w-56">
                {menu}
              </DropdownMenuContent>
            </DropdownMenu>
            <SidebarAction onClick={onNewThread} title={`New thread in ${name}`} aria-label={`New thread in ${name}`}>
              <ComposeIcon size={14} />
            </SidebarAction>
          </SidebarRowActions>
        </>
      )}
    </SidebarRow>
  );
}

/**
 * Local's branch, as a picker that checks out another one the way `git checkout` would. Local's threads stay in Local;
 * only the files change. Branches are loaded each time it opens.
 */
function BranchPicker({
  projectId,
  current,
  disabled,
  onPick,
  onNewWorktree,
}: {
  projectId: string;
  /** Local's branch; null while detached. */
  current: string | null;
  disabled: boolean;
  onPick: (branch: string) => void;
  onNewWorktree: () => void;
}) {
  const [branches, setBranches] = useState<LocalBranch[] | null>(null);
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (!open) return;
        void window.rokura
          .listLocalBranches(projectId)
          .then(setBranches)
          .catch(() => setBranches([]));
      }}
    >
      <DropdownMenuTrigger
        disabled={disabled}
        title="Check out another branch in Local"
        className={cn(BRANCH_CHIP, "cursor-pointer hover:bg-hairline-strong hover:text-ink aria-expanded:text-ink")}
      >
        <GitBranchIcon size={9} className="shrink-0" />
        <span className="truncate">{current ?? "detached HEAD"}</span>
        <ChevronDownIcon size={10} className="shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={4} className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Check out in Local</DropdownMenuLabel>
          <p className="px-2 pb-1.5 type-caption text-muted-soft">
            Same as git checkout in your terminal. Threads in Local stay in Local.
          </p>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {branches === null && (
            <p className="flex items-center gap-1.5 px-2 py-1.5 type-caption text-muted-soft">
              <SpinnerIcon size={11} />
              Loading branches
            </p>
          )}
          {branches?.length === 0 && <p className="px-2 py-1.5 type-caption text-muted-soft">No branches</p>}
          {branches?.map((b) => (
            <DropdownMenuItem
              key={b.name}
              disabled={b.heldBy !== null}
              onClick={() => b.name !== current && onPick(b.name)}
            >
              <GitBranchIcon size={13} />
              <span className="flex-1 truncate">{b.name}</span>
              {b.heldBy ? (
                <span className="max-w-28 truncate type-caption text-muted-soft">in {b.heldBy}</span>
              ) : (
                b.isDefault && <span className="type-caption text-muted-soft">default</span>
              )}
              {b.name === current && <CheckIcon size={12} />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onNewWorktree}>
          <PlusIcon size={13} />
          New worktree…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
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

/** Uncommitted files, or a check once all its work is in its base. */
function Badges({ status, base, merged }: { status: BranchStatus; base: string | null; merged: boolean }) {
  if (status.missing) return null;
  if (merged)
    return (
      <SidebarMeta title={`Merged into ${base ?? "its base branch"}`} className="flex items-center">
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
    </span>
  );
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
  const pad = depth ? "pl-[30px]" : "pl-[11px]";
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
      {/* Under a place's row, its compose button starts a thread; only an ungrouped project needs a row for it. */}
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
  onResolve,
  onResolveManually,
  onFix,
}: {
  notice: Notice;
  onDismiss: () => void;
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
  const warn = Boolean(error) || blocked !== null || warnings.length > 0;
  const verb = notice.again?.verb ?? "merge";
  const fixLabel = blocked
    ? [blocked.commit && "commit", blocked.switchTo && `switch Local to ${blocked.switchTo}`, verb]
        .filter(Boolean)
        .join(", ")
        .replace(new RegExp(`, ${verb}$`), ` and ${verb}`)
        .replace(/^./, (c) => c.toUpperCase())
    : "";
  const buttonClass =
    "cursor-pointer rounded-(--radius-xs) border border-hairline-soft bg-surface/70 px-2.5 py-1 type-small text-ink transition-colors hover:bg-surface";
  // Conflicts, a blocked action and warnings need a look, so those stay; anything else lingers a while, and holds still
  // while the pointer is on it.
  const sticky = conflicts.length > 0 || blocked !== null || warnings.length > 0;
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
  const headline = colon > 0 ? `${text.slice(0, colon)}.` : cut > 0 ? text.slice(0, cut + 1) : text;
  const detail = cut > 0 ? text.slice(cut + 2).replace(/^./, (c) => c.toUpperCase()) : "";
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
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="-mr-1 flex size-6 shrink-0 cursor-pointer items-center justify-center self-center rounded-full text-muted-ink transition-colors hover:bg-hairline-soft hover:text-ink"
        >
          <XIcon size={13} />
        </button>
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
