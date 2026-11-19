import type {
  BranchStatus,
  RepoBranchStatus,
  Worktree,
} from '@n8n-loop/protocol/host-api/types';

/** How many threads a place lists before "N more". */
export const THREAD_LIMIT = 5;

/** A branch, as a caption on its own line under a place's name. */
export const BRANCH_LINE =
  'flex max-w-full min-w-0 items-center gap-1 self-start type-caption leading-4';

/** A repository's folder name, from its path. */
export const repoName = (r: {path: string}): string =>
  r.path.split(/[\\/]/).filter(Boolean).pop() ?? r.path;

/** A folder as the user would type it in a terminal, with the home folder as ~. */
export const displayPath = (path: string): string =>
  path.replace(/^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/, '~');

/** A repository's state as a tooltip line, e.g. "rokura: feat/x, 3 ahead, 2 uncommitted". */
export const repoLine = (r: RepoBranchStatus): string =>
  [
    `${r.name}: ${r.branch ?? 'detached HEAD'}`,
    r.ahead ? `${r.ahead} ahead` : '',
    r.dirty ? `${r.dirty} uncommitted` : '',
  ]
    .filter(Boolean)
    .join(', ');

/** A worktree's branches, each once: one per repository, usually all the same. */
export const branchesOf = (w: Worktree): string =>
  [...new Set(w.repos.map(r => r.branch))].join(', ');

/** Files conflict, or a merge or rebase waits to be finished. */
export const hasConflicts = (s: BranchStatus): boolean =>
  s.conflicts > 0 || s.unfinished;
