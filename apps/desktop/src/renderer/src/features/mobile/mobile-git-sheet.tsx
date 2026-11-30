import type {
  Placement,
  Project,
  ThreadSummary,
} from '@n8n-loop/protocol/host-api/types';
import {
  AlertTriangleIcon,
  FileDiffIcon,
  GitBranchIcon,
  Loader2Icon,
} from 'lucide-react';
import type {ReactNode} from 'react';

import {GitNotice} from '@/features/sidebar/git-notice';
import {
  mainActions,
  type PlaceAction,
  worktreeActions,
} from '@/features/sidebar/place-actions';
import {useGitActions} from '@/features/sidebar/use-git-actions';
import {useWorktreeStatus} from '@/features/sidebar/use-worktree-status';
import type {Place} from '@/lib/places';
import {cn} from '@/lib/utils';

import {MobileSheet} from './mobile-sheet';

/**
 * Full-power Git & Branch sheet for mobile (<768px):
 * - Top bar: branch-level git actions (Pull, Merge from base, Rebase onto base,
 *   Merge into base, Resolve conflicts, Review all changes).
 * - Body: the real `SourceControl` component (BranchPicker, Fetch, Stage/Unstage/Discard,
 *   Commit, Commit & push, Push/Pull/Sync, AI commit message, PR creation, CI checks, comments).
 */
export function MobileGitSheet({
  open,
  onClose,
  project,
  threads,
  place,
  branchLabel,
  conflictsCount,
  onOpenConflicts,
  onReviewAll,
  sourceControl,
}: {
  open: boolean;
  onClose: () => void;
  project: Project;
  threads: ThreadSummary[];
  place: Place | null;
  branchLabel: string | null;
  conflictsCount: number;
  onOpenConflicts?: () => void;
  onReviewAll?: () => void;
  sourceControl: ReactNode;
}) {
  const placement: Placement = place?.placement ?? 'local';
  const worktreeId = place?.worktreeId ?? null;
  const worktree = worktreeId
    ? project.worktrees.find(w => w.id === worktreeId)
    : undefined;

  const [localStatus, reloadLocal] = useWorktreeStatus(
    project.id,
    open && placement === 'local',
    'mobile',
    'local',
  );

  const [cloudStatus, reloadCloud] = useWorktreeStatus(
    project.id,
    open && placement === 'cloud',
    'mobile',
    'cloud',
  );

  const status = placement === 'cloud' ? cloudStatus : localStatus;
  const gitActions = useGitActions(project, threads, reloadLocal, reloadCloud);

  const actions: PlaceAction[] = (() => {
    if (!status?.git) return [];
    const defaultBranch = status.defaultBranch ?? null;

    if (worktree) {
      const ws = status.worktrees[worktree.id];
      const base = defaultBranch;
      const blocked =
        Boolean(defaultBranch) &&
        worktree.repos.some(r => r.branch === defaultBranch);

      return worktreeActions({
        project,
        worktree,
        branch:
          branchLabel ??
          worktree.repos.map(r => r.branch).join(', ') ??
          worktree.name,
        base,
        defaultBranch,
        busy: gitActions.busy,
        ws,
        run: gitActions.run,
        blocked,
        placement,
      });
    }

    const branch = status.branch ?? null;
    const base =
      defaultBranch && branch && branch !== defaultBranch
        ? defaultBranch
        : null;

    return mainActions({
      project,
      placement,
      status: status.current,
      branch,
      base,
      busy: gitActions.busy,
      run: gitActions.run,
      mergeBlocked: project.worktrees.some(
        w =>
          Boolean(defaultBranch) &&
          branch !== defaultBranch &&
          !w.problem &&
          w.repos.some(r => r.branch === defaultBranch),
      ),
      onPull: b => {
        if (b) void gitActions.pullLocal(b, placement);
      },
    });
  })();

  const notice = gitActions.notice;

  return (
    <>
      {notice && (
        <GitNotice
          notice={notice}
          onDismiss={n => gitActions.setNotice(cur => (cur === n ? null : cur))}
          onResolve={() => {
            const p = notice.placement ?? placement;
            void gitActions.askAgent(
              notice.inLocal ? null : (notice.worktreeId ?? worktreeId),
              p,
            );

            onClose();
          }}
          onResolveManually={
            onOpenConflicts
              ? () => {
                  onClose();
                  onOpenConflicts();
                }
              : undefined
          }
          onFix={
            notice.result?.blocked && notice.again
              ? () => {
                  const blocked = notice.result?.blocked;
                  const again = notice.again;
                  if (!blocked || !again) return;
                  const verb =
                    again.verb === 'merge'
                      ? 'Merging…'
                      : again.verb === 'rebase'
                        ? 'Rebasing…'
                        : 'Updating…';

                  void gitActions.run(() => again.run(blocked), {
                    activity: {
                      at: worktreeId ?? placement,
                      title: verb,
                      text: verb,
                    },
                    worktreeId: notice.worktreeId,
                    inLocal: notice.inLocal,
                    again,
                    placement: notice.placement,
                  });
                }
              : undefined
          }
        />
      )}
      <MobileSheet
        open={open}
        onClose={onClose}
        tall
        title={
          <span className="flex items-center gap-1.5">
            <GitBranchIcon size={14} className="shrink-0 text-muted-ink" />
            <span className="truncate">{branchLabel || 'Git & Branch'}</span>
          </span>
        }
        subtitle={
          gitActions.activity
            ? gitActions.activity.text
            : `${project.name} · ${worktree ? worktree.name : placement === 'cloud' ? 'Cloud' : 'Local'}`
        }
        headerRight={
          onReviewAll ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onReviewAll();
              }}
              className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-hairline bg-surface-soft px-2 type-caption font-medium text-ink transition-colors hover:bg-floor-hover"
            >
              <FileDiffIcon size={12} className="text-muted-ink" />
              Review
            </button>
          ) : undefined
        }
      >
        {(conflictsCount > 0 || actions.length > 0 || gitActions.activity) && (
          <div className="shrink-0 border-b border-hairline-soft bg-surface-soft/60 px-3 py-2">
            {gitActions.activity && (
              <div className="mb-1.5 flex items-center gap-1.5 type-caption text-muted-ink">
                <Loader2Icon size={12} className="animate-spin" />
                <span>{gitActions.activity.text}</span>
              </div>
            )}
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              {conflictsCount > 0 && onOpenConflicts && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenConflicts();
                  }}
                  className="flex shrink-0 items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 type-caption font-medium text-destructive"
                >
                  <AlertTriangleIcon size={12} />
                  Resolve {conflictsCount}{' '}
                  {conflictsCount === 1 ? 'conflict' : 'conflicts'}
                </button>
              )}
              {actions.map(action => {
                const Icon = action.icon;

                return (
                  <button
                    key={action.key}
                    type="button"
                    disabled={Boolean(action.blocked)}
                    title={action.blocked ?? action.label}
                    onClick={action.act}
                    className={cn(
                      'flex shrink-0 items-center gap-1.5 rounded-md border border-hairline bg-surface px-2.5 py-1.5 type-caption font-medium text-ink transition-colors',
                      action.blocked
                        ? 'cursor-not-allowed opacity-45'
                        : 'hover:bg-floor-hover active:bg-selected',
                    )}
                  >
                    <Icon size={12} className="text-muted-ink" />
                    <span>{action.label}</span>
                    {action.hint && (
                      <span className="text-muted-ink">{action.hint}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {sourceControl}
        </div>
      </MobileSheet>
    </>
  );
}
