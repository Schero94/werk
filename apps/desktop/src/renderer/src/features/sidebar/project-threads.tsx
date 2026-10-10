import type {
  BranchStatus,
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
  ArrowLeftRightIcon,
  ArrowUpIcon,
  FileDiffIcon,
  GitBranchIcon,
  GitForkIcon,
  GitMergeIcon,
  HouseIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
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
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { ProjectTabId } from "@/features/projects";
import { cn } from "@/lib/utils";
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
/** The current branch's icon badge: the theme's lavender accent, the same as the project icon, with a white icon. */
const CURRENT_COLOR = "text-[color-mix(in_oklab,var(--color-accent-3),var(--color-ink)_40%)]";
const CURRENT_MARK = `${CURRENT_COLOR} [&_svg]:stroke-[2.5]`;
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
}: {
  project: Project;
  workspace: Workspace;
  open: boolean;
  collapsed: Set<string>;
  onToggle: (key: string) => void;
  onEditProject: (project: Project, tab?: ProjectTabId) => void;
  onOpenThread?: () => void;
  onOpenConflicts?: (place: { projectId: string; worktreeId: string | null }) => void;
}) {
  /** Opens the conflicts page for the current branch (null) or a worktree, when the app offers one. */
  const openConflicts = onOpenConflicts
    ? (worktreeId: string | null) => onOpenConflicts({ projectId: project.id, worktreeId })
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
  /** The current branch's group just after a swap, highlighted for a moment so the user sees what is current now. Only
   * that group is marked: marking the worktree it traded with too reads as two selected rows. */
  const [flash, setFlash] = useState(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  const run: Run = async (fn, worktreeId = null, inMain = false, again) => {
    setBusy(true);
    try {
      const result = await fn();
      setNotice({ result, worktreeId, inMain, again });
      if (result.undo?.kind === "swap") {
        // An undo right after a swap restarts the highlight instead of having the first timer cut it short.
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

  const currentThreads = threads.filter((t) => t.worktreeId === null);
  const branchLabel = status?.branch ?? "detached HEAD";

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
      <GroupHeader
        groupKey={`${project.id}:current`}
        collapsed={collapsed}
        onToggle={onToggle}
        label={branchLabel}
        kind="current"
        isDefault={!!status?.defaultBranch && status.branch === status.defaultBranch}
        base={status?.defaultBranch && status.branch !== status.defaultBranch ? status.defaultBranch : null}
        highlight={flash}
        status={status?.current}
        activity={activity(currentThreads)}
        onConflicts={openConflicts && (() => openConflicts(null))}
        menu={
          <>
            <DropdownMenuItem onClick={() => void window.rokura.newThread(project.id)}>
              <ComposeIcon size={13} />
              New thread
            </DropdownMenuItem>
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
        onNewThread={() => void window.rokura.newThread(project.id)}
      />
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
            kind="worktree"
            isDefault={!!status?.defaultBranch && repo?.branch === status.defaultBranch}
            base={base}
            merged={merged}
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
              openConflicts: openConflicts && (() => openConflicts(w.id)),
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

  // Groups are ordered by branch, not by where the branch is checked out, so a swap doesn't reshuffle the list. The
  // default branch always comes first, wherever it is checked out.
  const isDefaultBranch = (branch: string) => !!status?.defaultBranch && branch === status.defaultBranch;
  const groups = [{ branch: status?.branch ?? "", node: currentGroup }, ...worktreeGroups].sort(
    (a, b) => Number(isDefaultBranch(b.branch)) - Number(isDefaultBranch(a.branch)) || a.branch.localeCompare(b.branch),
  );

  // The default branch gets a row of its own when nothing has it checked out, so it is always clear which one it is.
  const defaultName = status?.defaultBranch ?? null;
  const defaultMissing =
    !!defaultName &&
    status?.branch !== defaultName &&
    !project.worktrees.some((w) => w.repos.some((r) => r.branch === defaultName));
  const nodes = [
    defaultMissing && defaultName ? (
      <DefaultBranchRow
        key="default"
        branch={defaultName}
        current={status?.branch ?? null}
        busy={busy}
        onOpen={() => void run(() => window.rokura.openDefaultBranch(project.id, { makeCurrent: true }), null)}
      />
    ) : null,
    ...groups.map((g) => g.node),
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
        <NameWorktree
          onCancel={() => setNaming(false)}
          onCreate={(branch) => {
            setNaming(false);
            void run(() => window.rokura.createWorktree(project.id, branch ? { branch } : {}));
          }}
        />
      )}

      {notice && (
        <NoticeCard
          notice={notice}
          onDismiss={() => setNotice(null)}
          onUndo={
            notice.result?.undo
              ? () => {
                  const undo = notice.result!.undo!;
                  void run(() => window.rokura.swapWorktree(project.id, undo.worktreeId));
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
  openConflicts,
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
  openConflicts?: () => void;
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
            `Remove the worktree for ${branch}?\nIts ${own.length} thread(s) move to the current branch. The branch is kept unless it is merged.`,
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
      <DropdownMenuItem
        disabled={!usable}
        onClick={() => void run(() => window.rokura.swapWorktree(project.id, worktree.id))}
      >
        <ArrowLeftRightIcon size={13} />
        Set to current branch
      </DropdownMenuItem>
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
          if (!confirm(`Merge ${branch} into the default branch?\nThe merge happens in the main checkout.`)) return;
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

/** The line under a group's branch: where it is checked out, what it is, and what it comes from. How it stands against
 * that base is in the badges on the line above, so this line is short and loses only the base's tail when cut. */
function captionParts({
  kind,
  isDefault,
  base,
  status,
  problem,
}: {
  kind: "current" | "worktree";
  isDefault: boolean;
  base: string | null;
  status?: BranchStatus;
  problem?: string | null;
}): CaptionPart[] {
  const parts: CaptionPart[] = [{ text: kind === "current" ? "Local" : "Worktree" }];
  if (problem) return [...parts, { text: problem, attention: true }];
  if (status?.missing) return [...parts, { text: "folder missing", attention: true }];
  if (isDefault) parts.push({ text: "default" });
  if (base) parts.push({ text: `from ${base}` });
  return parts;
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

function GroupHeader({
  groupKey,
  collapsed,
  onToggle,
  label,
  kind,
  isDefault,
  base,
  merged,
  highlight,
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
  /** Checked out in the project's own folder, or in a worktree; the icon follows it. */
  kind: "current" | "worktree";
  /** The group holds the default branch, wherever it is checked out. */
  isDefault: boolean;
  /** What ahead and behind are counted against. */
  base: string | null;
  merged?: boolean;
  /** Shown while the group is folded, so a running or finished thread isn't hidden. */
  activity?: Activity;
  /** Briefly tinted after a swap; only a background, so it fades out and isn't mistaken for the selected row. */
  highlight?: boolean;
  status?: BranchStatus;
  problem?: string | null;
  menu: React.ReactNode;
  onNewThread: () => void;
  /** Opens the page to resolve the group's conflicts; shown as a badge while it has any. */
  onConflicts?: () => void;
}) {
  const open = !collapsed.has(groupKey);
  const parts = captionParts({ kind, isDefault, base, status, problem });
  const caption = parts.map((p) => p.text).join(" · ");
  return (
    <div className={cn("rounded-(--radius-sm) transition-colors duration-500", highlight && "bg-hairline-soft")}>
      <SidebarRow className="h-auto">
        <SidebarRowMain
          className={cn("items-start py-1 pl-[17px]", kind === "current" ? "text-ink" : "text-muted-ink")}
          onClick={() => onToggle(groupKey)}
          aria-expanded={open}
          title={`${label}\n${caption}`}
        >
          <span className="flex h-5 shrink-0 items-center">
            <ChevronRightIcon
              size={10}
              className={cn("transition-transform duration-(--duration-fast) ease-(--ease-out)", open && "rotate-90")}
            />
          </span>
          <span
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded-(--radius-xs)",
              kind === "current" && CURRENT_MARK,
            )}
          >
            {kind === "current" ? <HouseIcon size={12} /> : <GitForkIcon size={12} />}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex h-5 min-w-0 items-center gap-1.5">
              <SidebarLabel className={cn(kind === "current" && cn("font-medium", CURRENT_COLOR))}>
                {label}
              </SidebarLabel>
              {!open && <ActivityMark activity={activity ?? null} />}
              {status && !problem && <Badges status={status} base={base} merged={!!merged} />}
            </span>
            <span className="truncate type-caption text-muted-soft">
              {parts.map((p, i) => (
                <span key={p.text} className={cn(p.attention && "text-attention")}>
                  {i > 0 && <span className="text-muted-soft"> · </span>}
                  {p.text}
                </span>
              ))}
            </span>
          </span>
        </SidebarRowMain>
        {/* Its own button, since the row's main button only folds the group. The row's actions cover it on hover. */}
        {status && hasConflicts(status) && (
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
        )}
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
      </SidebarRow>
    </div>
  );
}

/**
 * The default branch while nothing has it checked out: a dimmed row with no threads, whose menu checks it out locally;
 * the branch there now moves to a worktree. The default branch is never opened in a worktree of its own.
 */
function DefaultBranchRow({
  branch,
  current,
  busy,
  onOpen,
}: {
  branch: string;
  current: string | null;
  busy: boolean;
  onOpen: () => void;
}) {
  return (
    <SidebarRow className="h-auto">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <SidebarRowMain
              className="items-start py-1 pl-[17px] text-muted-soft"
              title={`Default branch · ${branch} isn't checked out anywhere`}
              aria-label={`Check out ${branch}`}
            />
          }
        >
          {/* Lines the icon up with the groups below, which have a chevron here. */}
          <span className="w-[10px] shrink-0" />
          <span className="flex size-5 shrink-0 items-center justify-center rounded-(--radius-xs)">
            <GitBranchIcon size={12} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex h-5 items-center">
              <SidebarLabel>{branch}</SidebarLabel>
            </span>
            <span className="truncate type-caption">Not checked out · default</span>
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={4} className="min-w-56">
          <DropdownMenuItem
            disabled={busy || !current}
            title={current ? `${current} moves to a new worktree, with its threads` : undefined}
            onClick={onOpen}
          >
            <ArrowLeftRightIcon size={13} />
            Switch Local to {branch}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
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

function NameWorktree({ onCreate, onCancel }: { onCreate: (branch: string) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") onCreate(name.trim());
    if (e.key === "Escape") onCancel();
  };
  return (
    <div className="px-2 py-1">
      <Input
        autoFocus
        value={name}
        placeholder="New branch name (Enter to create)"
        className="h-6 px-1 py-0 type-small md:text-(length:--text-small-size)"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={onCancel}
      />
    </div>
  );
}

function NoticeCard({
  notice,
  onDismiss,
  onUndo,
  onResolve,
  onResolveManually,
  onFix,
}: {
  notice: Notice;
  onDismiss: () => void;
  onUndo?: () => void;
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
        <div className="-mr-1 flex shrink-0 items-center gap-1 self-center">
          {onUndo && (
            <button type="button" className={buttonClass} onClick={onUndo}>
              Undo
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
