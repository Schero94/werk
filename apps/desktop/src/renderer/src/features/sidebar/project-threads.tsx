import type {
  BranchStatus,
  Project,
  ThreadSummary,
  Workspace,
  Worktree,
  WorktreeResult,
  WorktreeStatus,
} from "@shared/types";
import { ArrowLeftRightIcon, GitBranchIcon, GitMergeIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useState } from "react";
import { ChevronRightIcon, MoreIcon, PlusIcon, TrashIcon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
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
const STRATEGY_KEY = "rokura.mergeStrategy";

type Strategy = "merge" | "rebase";
const loadStrategy = (): Strategy => (localStorage.getItem(STRATEGY_KEY) === "rebase" ? "rebase" : "merge");

/** Electron prefixes errors thrown in main; the message after it is the one meant for the user. */
const cleanError = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

interface Notice {
  result?: WorktreeResult;
  error?: string;
  /** Where to send the agent to resolve conflicts. */
  worktreeId?: string | null;
}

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
}: {
  project: Project;
  workspace: Workspace;
  open: boolean;
  collapsed: Set<string>;
  onToggle: (key: string) => void;
  onEditProject: (project: Project) => void;
  onOpenThread?: () => void;
}) {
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
  const [notice, setNotice] = useState<Notice | null>(null);
  const [naming, setNaming] = useState(false);
  /** Groups whose branch just changed, highlighted for a moment so the user sees what is current now. */
  const [flash, setFlash] = useState<string[]>([]);

  const run = async (fn: () => Promise<WorktreeResult>, worktreeId: string | null = null) => {
    setBusy(true);
    try {
      const result = await fn();
      setNotice({ result, worktreeId });
      if (result.undo?.kind === "swap") {
        setFlash(["current", result.undo.worktreeId]);
        setTimeout(() => setFlash([]), 2500);
      }
    } catch (err) {
      setNotice({ error: cleanError(err) });
    } finally {
      setBusy(false);
      reload();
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
          onMore={() => onEditProject(project)}
        />
      </ul>
    );
  }

  const strategy = loadStrategy();
  const currentThreads = threads.filter((t) => t.worktreeId === null);
  const branchLabel = status?.branch ?? "detached HEAD";

  const askAgent = async (worktreeId: string) => {
    const latest = threads.find((t) => t.worktreeId === worktreeId);
    if (latest) await window.rokura.openThread(latest.id);
    else await window.rokura.newThread(project.id, worktreeId);
    await window.rokura.sendMessage({
      text: "Updating this branch from its base hit merge conflicts. Resolve them: look at `git status`, fix each conflicted file, stage them and finish the merge or rebase. Don't discard either side's changes without saying so.",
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
        title={`Current branch · ${branchLabel}`}
        label={branchLabel}
        kind="current"
        highlight={flash.includes("current")}
        status={status?.current}
        menu={
          <>
            <DropdownMenuItem onClick={() => void window.rokura.newThread(project.id)}>
              <PlusIcon size={13} />
              New thread
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={busy || !status?.branch}
              onClick={() => {
                const dirty = status?.current.dirty ?? 0;
                const moving = currentThreads.length;
                const text = [
                  `Move ${branchLabel} into a worktree?`,
                  dirty ? `Its ${dirty} uncommitted ${dirty === 1 ? "change" : "changes"} move with it.` : "",
                  moving ? `${moving === 1 ? "Its thread follows" : `Its ${moving} threads follow`}.` : "",
                  "The main checkout goes back to the branch it was on before. You can undo this.",
                ]
                  .filter(Boolean)
                  .join("\n");
                if (confirm(text)) {
                  void run(() =>
                    window.rokura.moveToWorktree(project.id, { threadIds: currentThreads.map((t) => t.id) }),
                  );
                }
              }}
            >
              <ArrowLeftRightIcon size={13} />
              Move to a worktree
            </DropdownMenuItem>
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
            onMore={() => onEditProject(project)}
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
    return {
      branch: repo?.branch ?? "",
      node: (
        <div key={w.id}>
          <GroupHeader
            groupKey={key}
            collapsed={collapsed}
            onToggle={onToggle}
            title={`Worktree · ${repo?.branch}${base ? ` (based on ${base})` : ""}`}
            label={repo?.branch ?? "worktree"}
            kind="worktree"
            highlight={flash.includes(w.id)}
            status={ws}
            problem={w.problem}
            menu={worktreeMenu({ project, worktree: w, base, busy, ws, strategy, run, own, reload })}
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
                onMore={() => onEditProject(project)}
              />
            </ul>
          )}
        </div>
      ),
    };
  });

  // Groups are ordered by branch, not by where the branch is checked out, so a swap doesn't reshuffle the list.
  const groups = [{ branch: status?.branch ?? "", node: currentGroup }, ...worktreeGroups].sort((a, b) =>
    a.branch.localeCompare(b.branch),
  );

  return (
    <div className="mt-0.5 space-y-1">
      {groups.map((g) => g.node)}

      {naming && (
        <NameWorktree
          onCancel={() => setNaming(false)}
          onCreate={(branch) => {
            setNaming(false);
            void run(() => window.rokura.createWorktree(project.id, branch ? { branch } : {}));
          }}
        />
      )}

      {busy && <p className="px-2 py-1 type-small text-muted-ink">Working…</p>}
      {notice && (
        <NoticeCard
          notice={notice}
          onDismiss={() => setNotice(null)}
          onUndo={
            notice.result?.undo
              ? () => {
                  const undo = notice.result!.undo!;
                  void run(() => {
                    if (undo.kind === "swap") return window.rokura.swapWorktree(project.id, undo.worktreeId);
                    if (undo.kind === "toCurrent") return window.rokura.moveToCurrent(project.id, undo.worktreeId);
                    return window.rokura.moveToWorktree(project.id, {
                      threadIds: undo.threadIds,
                      switchTo: undo.switchTo,
                    });
                  });
                }
              : undefined
          }
          onResolve={notice.worktreeId ? () => void askAgent(notice.worktreeId!) : undefined}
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
  strategy,
  run,
  own,
  reload,
}: {
  project: Project;
  worktree: Worktree;
  base: string | null;
  busy: boolean;
  ws: BranchStatus | undefined;
  strategy: Strategy;
  run: (fn: () => Promise<WorktreeResult>, worktreeId?: string | null) => Promise<void>;
  own: ThreadSummary[];
  reload: () => void;
}) {
  const branch = worktree.repos.map((r) => r.branch).join(", ");
  const usable = !busy && !worktree.problem;
  return (
    <>
      <DropdownMenuItem
        onClick={() => void window.rokura.newThread(project.id, worktree.id)}
        disabled={!!worktree.problem}
      >
        <PlusIcon size={13} />
        New thread
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        disabled={!usable}
        onClick={() => {
          const text = [
            `Swap ${branch} with the current branch?`,
            `The main checkout (where you run the app) gets ${branch}; the worktree gets the branch that is there now.`,
            "Uncommitted changes stay with their branch, and threads follow it. Swap again to flip back.",
          ].join("\n");
          if (confirm(text)) void run(() => window.rokura.swapWorktree(project.id, worktree.id));
        }}
      >
        <ArrowLeftRightIcon size={13} />
        Swap with current branch
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!usable}
        onClick={() => {
          const dirty = ws?.dirty ?? 0;
          const text = [
            `Move ${branch} back to the current branch?`,
            dirty ? `Its ${dirty} uncommitted ${dirty === 1 ? "change" : "changes"} come along.` : "",
            "Uncommitted changes in the main checkout are stashed first. The worktree is removed. You can undo this.",
          ]
            .filter(Boolean)
            .join("\n");
          if (confirm(text)) void run(() => window.rokura.moveToCurrent(project.id, worktree.id));
        }}
      >
        <ArrowLeftRightIcon size={13} />
        Move to current branch
      </DropdownMenuItem>
      {base && (
        <>
          <DropdownMenuItem
            disabled={!usable || ws?.behind === 0}
            onClick={() => void run(() => window.rokura.syncWorktree(project.id, worktree.id, strategy), worktree.id)}
          >
            <RefreshCwIcon size={13} />
            Update from {base}
            {ws?.behind ? ` (${ws.behind} new)` : ""}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!usable || (ws?.ahead === 0 && ws.behind === 0)}
            onClick={() => {
              if (confirm(`Land ${branch} into ${base}?\nIt is updated from ${base} first if it is behind.`)) {
                void run(
                  () => window.rokura.landWorktree(project.id, worktree.id, { strategy, remove: false }),
                  worktree.id,
                );
              }
            }}
          >
            <GitMergeIcon size={13} />
            Land into {base}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!usable}
            onClick={() => {
              if (
                confirm(`Land ${branch} into ${base} and remove the worktree?\nIts threads move to the current branch.`)
              ) {
                void run(
                  () => window.rokura.landWorktree(project.id, worktree.id, { strategy, remove: true }),
                  worktree.id,
                );
              }
            }}
          >
            <GitMergeIcon size={13} />
            Land and remove
          </DropdownMenuItem>
        </>
      )}
      <DropdownMenuItem
        onClick={() => {
          const next: Strategy = strategy === "merge" ? "rebase" : "merge";
          localStorage.setItem(STRATEGY_KEY, next);
          reload();
        }}
      >
        <RefreshCwIcon size={13} />
        Update by {strategy === "merge" ? "merging (switch to rebase)" : "rebasing (switch to merge)"}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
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
        Remove worktree
      </DropdownMenuItem>
    </>
  );
}

function useWorktreeStatus(projectId: string, enabled: boolean, signature: string) {
  const [status, setStatus] = useState<WorktreeStatus | null>(null);
  const load = useCallback(() => {
    window.rokura.getWorktreeStatus(projectId).then(setStatus, () => undefined);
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
  title,
  label,
  kind,
  highlight,
  status,
  problem,
  menu,
  onNewThread,
}: {
  groupKey: string;
  collapsed: Set<string>;
  onToggle: (key: string) => void;
  title: string;
  label: string;
  kind: "current" | "worktree";
  highlight?: boolean;
  status?: BranchStatus;
  problem?: string | null;
  menu: React.ReactNode;
  onNewThread: () => void;
}) {
  const open = !collapsed.has(groupKey);
  return (
    <div
      className={cn(
        "rounded-(--radius-sm) transition-colors duration-500",
        highlight && "bg-hairline-soft ring-1 ring-focus-ring",
      )}
    >
      <SidebarRow>
        <SidebarRowMain
          className={cn("pl-[17px]", kind === "current" ? "text-ink" : "text-muted-ink")}
          onClick={() => onToggle(groupKey)}
          aria-expanded={open}
          title={title}
        >
          <ChevronRightIcon
            size={10}
            className={cn(
              "shrink-0 transition-transform duration-(--duration-fast) ease-(--ease-out)",
              open && "rotate-90",
            )}
          />
          <GitBranchIcon size={12} className="shrink-0" />
          <SidebarLabel className={cn(kind === "worktree" ? "italic" : "font-medium")}>{label}</SidebarLabel>
          {kind === "current" && (
            <SidebarMeta title="Checked out in your main folder, where you run the app">current</SidebarMeta>
          )}
          {problem ? (
            <SidebarMeta title={problem} className="text-attention">
              !
            </SidebarMeta>
          ) : (
            status && <Badges status={status} />
          )}
        </SidebarRowMain>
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
            <PlusIcon size={14} />
          </SidebarAction>
        </SidebarRowActions>
      </SidebarRow>
    </div>
  );
}

/** Uncommitted files, and commits ahead of and behind the base branch. */
function Badges({ status }: { status: BranchStatus }) {
  if (status.missing) return <SidebarMeta title="Its folder is missing">missing</SidebarMeta>;
  return (
    <span className="flex shrink-0 items-center gap-1">
      {status.dirty > 0 && (
        <SidebarMeta title={`${status.dirty} uncommitted ${status.dirty === 1 ? "file" : "files"}`}>
          ●{status.dirty}
        </SidebarMeta>
      )}
      {status.ahead > 0 && (
        <SidebarMeta title={`${status.ahead} commits not in the base branch`}>↑{status.ahead}</SidebarMeta>
      )}
      {status.behind > 0 && (
        <SidebarMeta title={`${status.behind} commits in the base branch you don't have`} className="text-attention">
          ↓{status.behind}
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
  const pad = depth ? "pl-[41px]" : "pl-[29px]";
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
      {threads.slice(0, THREAD_LIMIT).map((thread) => (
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
              "h-7 w-full cursor-pointer rounded-(--radius-sm) pr-2 text-left type-small text-muted-ink hover:bg-surface-card hover:text-ink",
              pad,
            )}
            onClick={onMore}
          >
            {threads.length - THREAD_LIMIT} more…
          </button>
        </li>
      )}
      {threads.length === 0 && !drafting && (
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
}: {
  notice: Notice;
  onDismiss: () => void;
  onUndo?: () => void;
  onResolve?: () => void;
}) {
  const { result, error } = notice;
  const conflicts = result?.conflicts ?? [];
  const button =
    "cursor-pointer rounded-(--radius-xs) px-1.5 py-0.5 type-small text-ink underline-offset-2 hover:underline";
  return (
    <div className="mx-2 mt-1 rounded-(--radius-sm) border border-hairline-soft bg-surface-card p-2 type-small">
      <div className="flex items-start gap-1.5">
        <p className={cn("min-w-0 flex-1 whitespace-normal", error && "text-attention")}>{error ?? result?.message}</p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="cursor-pointer text-muted-ink hover:text-ink"
        >
          <XIcon size={12} />
        </button>
      </div>
      {result?.warnings.map((w) => (
        <p key={w} className="mt-1 whitespace-normal text-muted-ink">
          {w}
        </p>
      ))}
      {conflicts.length > 0 && (
        <p className="mt-1 whitespace-normal text-muted-ink">Conflicts: {conflicts.join(", ")}</p>
      )}
      {(onUndo || (conflicts.length > 0 && onResolve)) && (
        <div className="mt-1 flex gap-1">
          {onUndo && (
            <button type="button" className={button} onClick={onUndo}>
              Undo
            </button>
          )}
          {conflicts.length > 0 && onResolve && (
            <button type="button" className={button} onClick={onResolve}>
              Ask the agent to resolve
            </button>
          )}
        </div>
      )}
    </div>
  );
}
