import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {
  worktreeService,
  type WorktreeService,
} from '../worktrees/worktree-service';

type WorktreeHandlers = Pick<
  Handlers,
  | 'getWorktreeStatus'
  | 'getWorktreePrs'
  | 'createWorktree'
  | 'listBranches'
  | 'fetchBranches'
  | 'listLocalBranches'
  | 'checkoutLocal'
  | 'renameWorktree'
  | 'swapWithLocal'
  | 'openPlace'
  | 'syncWorktree'
  | 'syncCurrent'
  | 'pullCurrent'
  | 'gitJob'
  | 'mergeWorktree'
  | 'mergeCurrent'
  | 'removeWorktree'
  | 'getConflicts'
  | 'resolveConflict'
  | 'finishConflicts'
  | 'abortConflicts'
>;

/** The worktree calls, forwarded to the worktree service; the git queue's jobs are run or dropped here. */
export function worktreeHandlers(
  ctx: AppContext,
  s: WorktreeService = worktreeService(ctx),
): WorktreeHandlers {
  return {
    getWorktreeStatus: s.status,
    getWorktreePrs: s.prs,
    createWorktree: s.create,
    listBranches: s.branches,
    fetchBranches: s.fetch,
    listLocalBranches: s.localBranches,
    checkoutLocal: s.checkout,
    renameWorktree: s.rename,
    swapWithLocal: s.swap,
    openPlace: s.open,
    syncWorktree: s.sync,
    syncCurrent: s.syncMain,
    pullCurrent: s.pullMain,
    mergeWorktree: s.merge,
    mergeCurrent: s.mergeMain,
    removeWorktree: s.remove,
    getConflicts: s.conflicts,
    resolveConflict: s.resolveConflict,
    finishConflicts: s.finishConflicts,
    abortConflicts: s.abortConflicts,
    gitJob(id, action) {
      if (action === 'run') ctx.gitQueue.runNow(id);
      else ctx.gitQueue.remove(id);
    },
  };
}
